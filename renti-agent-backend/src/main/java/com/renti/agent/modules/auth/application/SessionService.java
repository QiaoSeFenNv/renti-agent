package com.renti.agent.modules.auth.application;

import java.time.OffsetDateTime;
import java.util.Optional;

import com.renti.agent.common.config.RentiProperties;
import com.renti.agent.infrastructure.persistence.entity.AdminSessionEntity;
import com.renti.agent.infrastructure.persistence.entity.UserSessionEntity;
import com.renti.agent.infrastructure.persistence.repository.AdminSessionRepository;
import com.renti.agent.infrastructure.persistence.repository.AdminUserRepository;
import com.renti.agent.infrastructure.persistence.repository.UserRepository;
import com.renti.agent.infrastructure.persistence.repository.UserSessionRepository;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 会话服务：用户/管理员双通道 Cookie 会话的创建、解析与吊销。
 */
@Service
@RequiredArgsConstructor
public class SessionService {

    public static final String USER_COOKIE = "renti_session";
    public static final String ADMIN_COOKIE = "renti_admin_session";

    /** 会话解析结果的缓存时长：短 TTL 换「禁用账号后很快生效」 */
    private static final long SESSION_CACHE_TTL_SECONDS = 600;

    private static final com.fasterxml.jackson.core.type.TypeReference<UserPrincipal> USER_PRINCIPAL_TYPE =
            new com.fasterxml.jackson.core.type.TypeReference<>() {
            };
    private static final com.fasterxml.jackson.core.type.TypeReference<AdminPrincipal> ADMIN_PRINCIPAL_TYPE =
            new com.fasterxml.jackson.core.type.TypeReference<>() {
            };

    private final UserRepository userRepository;
    private final UserSessionRepository userSessionRepository;
    private final AdminUserRepository adminUserRepository;
    private final AdminSessionRepository adminSessionRepository;
    private final PasswordService passwordService;
    private final RentiProperties properties;
    private final com.renti.agent.infrastructure.redis.RedisCacheService redisCache;
    private final com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings;

    /** 创建用户会话并返回 token 原文 */
    @Transactional
    public String createUserSession(Long userId, String clientId) {
        var token = passwordService.generateToken();
        var session = new UserSessionEntity();
        session.setUserId(userId);
        session.setTokenHash(passwordService.sha256Hex(token));
        session.setClientId(clientId);
        session.setExpiresAt(OffsetDateTime.now().plusSeconds(properties.security().sessionTtlSeconds()));
        userSessionRepository.save(session);
        return token;
    }

    @Transactional
    public String createAdminSession(Long adminId) {
        var token = passwordService.generateToken();
        var session = new AdminSessionEntity();
        session.setAdminId(adminId);
        session.setTokenHash(passwordService.sha256Hex(token));
        session.setExpiresAt(OffsetDateTime.now().plusSeconds(properties.security().adminSessionTtlSeconds()));
        adminSessionRepository.save(session);
        return token;
    }

    /** 由 Cookie token 解析当前用户（过期/不存在返回 empty） */
    @Transactional(readOnly = true)
    public Optional<UserPrincipal> resolveUser(String token) {
        if (token == null || token.isBlank()) {
            return Optional.empty();
        }
        var tokenHash = passwordService.sha256Hex(token);
        var cacheKey = "sess:user:" + tokenHash;
        var cached = sessionCacheEnabled() ? redisCache.get(cacheKey, USER_PRINCIPAL_TYPE) : null;
        if (cached != null) {
            return Optional.of(cached);
        }
        var resolved = userSessionRepository.findByTokenHash(tokenHash)
                .filter(session -> session.getExpiresAt().isAfter(OffsetDateTime.now()))
                .flatMap(session -> userRepository.findById(session.getUserId()))
                .filter(user -> "active".equals(user.getStatus()))
                .map(user -> new UserPrincipal(
                        user.getId(), user.getEmail(), user.getNickname(), user.isEmailVerified()));
        resolved.ifPresent(principal -> cachePrincipal(cacheKey, principal));
        return resolved;
    }

    @Transactional(readOnly = true)
    public Optional<AdminPrincipal> resolveAdmin(String token) {
        if (token == null || token.isBlank()) {
            return Optional.empty();
        }
        var tokenHash = passwordService.sha256Hex(token);
        var cacheKey = "sess:admin:" + tokenHash;
        var cached = sessionCacheEnabled() ? redisCache.get(cacheKey, ADMIN_PRINCIPAL_TYPE) : null;
        if (cached != null) {
            return Optional.of(cached);
        }
        var resolved = adminSessionRepository.findByTokenHash(tokenHash)
                .filter(session -> session.getExpiresAt().isAfter(OffsetDateTime.now()))
                .flatMap(session -> adminUserRepository.findById(session.getAdminId()))
                .map(admin -> new AdminPrincipal(admin.getId(), admin.getUsername(), admin.getDisplayName()));
        resolved.ifPresent(principal -> cachePrincipal(cacheKey, principal));
        return resolved;
    }

    /**
     * 会话热层：PG 仍是唯一权威（会话本身照常写库），Redis 只存解析结果。
     * TTL 只有 {@value #SESSION_CACHE_TTL_SECONDS} 秒——短到禁用账号/改资料后很快自然生效，
     * 又足以吃掉高频请求里的重复查表。
     */
    private void cachePrincipal(String cacheKey, Object principal) {
        if (sessionCacheEnabled()) {
            redisCache.put(cacheKey, principal, SESSION_CACHE_TTL_SECONDS);
        }
    }

    private boolean sessionCacheEnabled() {
        var config = integrationSettings.redis();
        return config.enabled() && config.sessionCache();
    }

    @Transactional
    public void revokeUserSession(String token) {
        if (token != null && !token.isBlank()) {
            var tokenHash = passwordService.sha256Hex(token);
            userSessionRepository.deleteByTokenHash(tokenHash);
            // 登出必须立刻失效，不能等 TTL 到期
            redisCache.evict("sess:user:" + tokenHash);
        }
    }

    @Transactional
    public void revokeAdminSession(String token) {
        if (token != null && !token.isBlank()) {
            var tokenHash = passwordService.sha256Hex(token);
            adminSessionRepository.deleteByTokenHash(tokenHash);
            redisCache.evict("sess:admin:" + tokenHash);
        }
    }

    /** 从请求 Cookie 中提取 token 原文 */
    public String extractToken(HttpServletRequest request, String cookieName) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) {
            return null;
        }
        for (Cookie cookie : cookies) {
            if (cookieName.equals(cookie.getName())) {
                return cookie.getValue();
            }
        }
        return null;
    }

    /** 写入会话 Cookie（HttpOnly + SameSite=Lax） */
    public void writeSessionCookie(HttpServletResponse response, String cookieName, String token, long maxAgeSeconds) {
        response.addHeader("Set-Cookie", "%s=%s; Max-Age=%d; Path=/; HttpOnly; SameSite=Lax%s".formatted(
                cookieName, token, maxAgeSeconds, properties.security().cookieSecure() ? "; Secure" : ""));
    }

    /** 清除会话 Cookie */
    public void clearSessionCookie(HttpServletResponse response, String cookieName) {
        writeSessionCookie(response, cookieName, "", 0);
    }
}
