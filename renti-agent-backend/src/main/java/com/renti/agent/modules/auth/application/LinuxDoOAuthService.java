package com.renti.agent.modules.auth.application;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.util.Base64;
import java.util.Map;

import com.fasterxml.jackson.core.type.TypeReference;
import com.renti.agent.infrastructure.client.HttpClientFactory;
import com.renti.agent.infrastructure.persistence.entity.UserEntity;
import com.renti.agent.infrastructure.persistence.repository.UserRepository;
import com.renti.agent.infrastructure.redis.RedisCacheService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Linux.do Connect OAuth2 登录（authorization_code）。
 *
 * <p>流程：/authorize 302 到 connect.linux.do → 回调换 token → 拉取用户信息 →
 * 按 linuxdo 账号 find-or-create 本地用户（邮箱缺省用 linuxdo_{id}@oauth.linux.do 占位，
 * 视为已验证）→ 建会话写 Cookie → 302 回前端。</p>
 *
 * <p>凭据通过环境变量 LINUXDO_CLIENT_ID / LINUXDO_CLIENT_SECRET 配置；未配置时前端不显示入口。</p>
 */
@Slf4j
@Service
public class LinuxDoOAuthService {

    private static final String AUTHORIZE_URL = "https://connect.linux.do/oauth2/authorize";
    /** 换 token / 拉用户信息走 Cloudflare Worker 反向代理（腾讯云无法直连 connect.linux.do） */
    private static final String TOKEN_URL_BASE = "https://doh.keyseek.online";
    private static final long STATE_TTL_MS = 10 * 60 * 1000L;
    /** OAuth state 在 Redis 中的 key 前缀 */
    private static final String STATE_KEY_PREFIX = "oauth:state:";

    private final UserRepository userRepository;
    private final PasswordService passwordService;
    private final SessionService sessionService;
    private final HttpClientFactory httpClientFactory;

    private final String clientId;
    private final String clientSecret;
    private final String redirectUri;
    private final String frontendBaseUrl;
    private final String proxyUrl;
    private final RedisCacheService redisCacheService;

    private final SecureRandom random = new SecureRandom();

    public LinuxDoOAuthService(UserRepository userRepository, PasswordService passwordService,
                               SessionService sessionService, HttpClientFactory httpClientFactory,
                               RedisCacheService redisCacheService,
                               @Value("${LINUXDO_CLIENT_ID:}") String clientId,
                               @Value("${LINUXDO_CLIENT_SECRET:}") String clientSecret,
                               @Value("${LINUXDO_REDIRECT_URI:http://127.0.0.1:8080/api/auth/oauth/linuxdo/callback}") String redirectUri,
                               @Value("${FRONTEND_BASE_URL:http://127.0.0.1:5173}") String frontendBaseUrl,
                               @Value("${LINUXDO_PROXY_URL:}") String proxyUrl) {
        this.userRepository = userRepository;
        this.passwordService = passwordService;
        this.sessionService = sessionService;
        this.httpClientFactory = httpClientFactory;
        this.redisCacheService = redisCacheService;
        this.clientId = clientId == null ? "" : clientId.strip();
        this.clientSecret = clientSecret == null ? "" : clientSecret.strip();
        this.proxyUrl = proxyUrl == null ? "" : proxyUrl.strip();
        this.redirectUri = redirectUri;
        this.frontendBaseUrl = frontendBaseUrl;
    }

    public boolean configured() {
        return !clientId.isBlank() && !clientSecret.isBlank();
    }

    /** 生成带一次性 state 的授权跳转地址 */
    public String authorizeUrl() {
        var bytes = new byte[24];
        random.nextBytes(bytes);
        var state = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        var now = String.valueOf(System.currentTimeMillis());
        redisCacheService.put(STATE_KEY_PREFIX + state, now, 600);
        return AUTHORIZE_URL
                + "?client_id=" + encode(clientId)
                + "&response_type=code"
                + "&state=" + encode(state)
                + "&redirect_uri=" + encode(redirectUri);
    }

    public String frontendUrl(String path) {
        return frontendBaseUrl.replaceAll("/+$", "") + path;
    }

    /** 授权码换会话：返回 session token；失败抛 IllegalStateException（调用方转前端错误页） */
    @Transactional
    @SuppressWarnings("unchecked")
    public String handleCallback(String code, String state) {
        if (code == null || code.isBlank()) {
            throw new IllegalStateException("授权被取消或缺少 code。");
        }
        var issuedAtStr = state == null ? null : redisCacheService.get(STATE_KEY_PREFIX + state, new TypeReference<String>(){});
        if (issuedAtStr == null) {
            throw new IllegalStateException("state 校验失败，请重新发起登录。");
        }
        redisCacheService.evict(STATE_KEY_PREFIX + state);

        var client = httpClientFactory.create(TOKEN_URL_BASE, proxyUrl, 15.0);
        var basic = Base64.getEncoder().encodeToString((clientId + ":" + clientSecret).getBytes(StandardCharsets.UTF_8));
        Map<String, Object> token = client.post()
                .uri("/oauth2/token")
                .header("Authorization", "Basic " + basic)
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .body("grant_type=authorization_code&code=" + encode(code) + "&redirect_uri=" + encode(redirectUri))
                .retrieve()
                .body(Map.class);
        var accessToken = token == null ? "" : String.valueOf(token.getOrDefault("access_token", ""));
        if (accessToken.isBlank() || "null".equals(accessToken)) {
            throw new IllegalStateException("获取 access_token 失败。");
        }

        Map<String, Object> profile = client.get()
                .uri("/api/user")
                .header("Authorization", "Bearer " + accessToken)
                .retrieve()
                .body(Map.class);
        if (profile == null || profile.get("id") == null) {
            throw new IllegalStateException("获取 Linux.do 用户信息失败。");
        }
        var externalId = String.valueOf(profile.get("id"));
        var username = str(profile.get("username"));
        var name = str(profile.get("name"));
        var email = str(profile.get("email")).toLowerCase();
        if (email.isBlank()) {
            email = "linuxdo_" + externalId + "@oauth.linux.do";
        }

        var user = findOrCreateUser(email, name.isBlank() ? username : name);
        log.info("linuxdo oauth login ok: linuxdoId={} username={} userId={}", externalId, username, user.getId());
        return sessionService.createUserSession(user.getId(), "oauth-linuxdo");
    }

    private UserEntity findOrCreateUser(String email, String displayName) {
        var existing = userRepository.findByEmailIgnoreCase(email).orElse(null);
        if (existing != null) {
            if (!existing.isEmailVerified()) {
                existing.setEmailVerified(true);
                existing.setUpdatedAt(OffsetDateTime.now());
                existing = userRepository.save(existing);
            }
            return existing;
        }
        var user = new UserEntity();
        user.setEmail(email);
        user.setNickname(displayName == null || displayName.isBlank() ? email.split("@", 2)[0] : displayName);
        // OAuth 用户没有本地密码：设置不可猜测的随机密码占位（后续可走改密码流程设置）
        var randomPassword = Base64.getUrlEncoder().withoutPadding()
                .encodeToString(java.security.SecureRandom.getSeed(24));
        user.setPasswordHash(passwordService.hash(randomPassword + "A1"));
        user.setPasswordAlgo(PasswordService.ALGO_BCRYPT);
        user.setEmailVerified(true);
        return userRepository.save(user);
    }

    private static String encode(String value) {
        return URLEncoder.encode(value == null ? "" : value, StandardCharsets.UTF_8);
    }

    private static String str(Object value) {
        return value == null || "null".equals(String.valueOf(value)) ? "" : String.valueOf(value).strip();
    }
}
