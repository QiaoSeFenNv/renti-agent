package com.renti.agent.modules.auth.api;

import java.util.Map;

import com.renti.agent.common.annotation.CurrentUser;
import com.renti.agent.common.config.RentiProperties;
import com.renti.agent.modules.auth.application.AuthService;
import com.renti.agent.modules.auth.application.SessionService;
import com.renti.agent.modules.auth.application.UserPrincipal;
import com.renti.agent.modules.auth.application.dto.ChangePasswordRequest;
import com.renti.agent.modules.auth.application.dto.LoginRequest;
import com.renti.agent.modules.auth.application.dto.RegisterRequest;
import com.renti.agent.modules.auth.application.dto.SessionRequest;
import com.renti.agent.modules.auth.application.dto.VerifyEmailRequest;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * 用户认证接口（注册/验证/登录/会话/登出/改密/偏好清除）。
 */
@Slf4j
@RestController
@RequiredArgsConstructor
public class AuthController {

    private final AuthService authService;
    private final SessionService sessionService;
    private final RentiProperties properties;
    private final com.renti.agent.modules.auth.application.LinuxDoOAuthService linuxDoOAuthService;
    private final com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings;

    // ----------------------------------------------------------- 登录功能探测

    /** 前端探测登录能力：游客登录开关 + 第三方登录可用性 */
    @GetMapping("/api/auth/features")
    public Map<String, Object> features() {
        return Map.of(
                "ok", true,
                "guestLogin", integrationSettings.auth().guestLoginEnabled(),
                "linuxdo", linuxDoOAuthService.configured());
    }

    /** 游客登录：后台开启时可用，创建独立游客账号并写会话 Cookie */
    @PostMapping("/api/auth/guest-login")
    public Map<String, Object> guestLogin(HttpServletRequest httpRequest, HttpServletResponse httpResponse) {
        if (!integrationSettings.auth().guestLoginEnabled()) {
            return Map.of("ok", false, "code", "guest_login_disabled",
                    "summary", "游客登录已关闭，请注册或使用已有账号登录。");
        }
        var outcome = authService.guestLogin(clientId(httpRequest));
        if (Boolean.TRUE.equals(outcome.body().get("ok")) && outcome.sessionToken() != null) {
            sessionService.writeSessionCookie(httpResponse, SessionService.USER_COOKIE,
                    outcome.sessionToken(), properties.security().sessionTtlSeconds());
        }
        log.info("guest login ok={}", outcome.body().get("ok"));
        return outcome.body();
    }

    // ---------------------------------------------------------- linux.do OAuth2

    /** 前端探测第三方登录是否可用 */
    @GetMapping("/api/auth/oauth/providers")
    public Map<String, Object> oauthProviders() {
        return Map.of("ok", true, "linuxdo", linuxDoOAuthService.configured());
    }

    /** 302 到 Linux.do 授权页（未配置时回登录页并带错误提示） */
    @GetMapping("/api/auth/oauth/linuxdo/authorize")
    public void linuxdoAuthorize(HttpServletResponse response) throws java.io.IOException {
        if (!linuxDoOAuthService.configured()) {
            response.sendRedirect(linuxDoOAuthService.frontendUrl("/login?oauthError="
                    + java.net.URLEncoder.encode("Linux.do 登录未配置", java.nio.charset.StandardCharsets.UTF_8)));
            return;
        }
        response.sendRedirect(linuxDoOAuthService.authorizeUrl());
    }

    /** Linux.do 回调：换 token → find-or-create 用户 → 写会话 Cookie → 回前端 */
    @GetMapping("/api/auth/oauth/linuxdo/callback")
    public void linuxdoCallback(@org.springframework.web.bind.annotation.RequestParam(required = false) String code,
                                @org.springframework.web.bind.annotation.RequestParam(required = false) String state,
                                HttpServletResponse response) throws java.io.IOException {
        try {
            var token = linuxDoOAuthService.handleCallback(code, state);
            sessionService.writeSessionCookie(response, SessionService.USER_COOKIE,
                    token, properties.security().sessionTtlSeconds());
            response.sendRedirect(linuxDoOAuthService.frontendUrl("/?oauth=linuxdo"));
        } catch (Exception exception) {
            log.warn("linuxdo oauth callback failed: {}", exception.getMessage());
            response.sendRedirect(linuxDoOAuthService.frontendUrl("/login?oauthError="
                    + java.net.URLEncoder.encode(exception.getMessage() == null ? "登录失败" : exception.getMessage(),
                            java.nio.charset.StandardCharsets.UTF_8)));
        }
    }

    @PostMapping("/api/auth/register")
    public Map<String, Object> register(@RequestBody RegisterRequest request) {
        var result = authService.register(request);
        log.info("auth register email={} ok={}", request.email(), result.get("ok"));
        return result;
    }

    @PostMapping("/api/auth/verify-email")
    public Map<String, Object> verifyEmail(@RequestBody VerifyEmailRequest request) {
        var result = authService.verifyEmail(request);
        log.info("auth verify-email email={} ok={}", request.email(), result.get("ok"));
        return result;
    }

    @PostMapping("/api/auth/login")
    public Map<String, Object> login(@RequestBody LoginRequest request,
                                     HttpServletRequest httpRequest,
                                     HttpServletResponse httpResponse) {
        var outcome = authService.login(request, clientId(httpRequest));
        if (Boolean.TRUE.equals(outcome.body().get("ok")) && outcome.sessionToken() != null) {
            sessionService.writeSessionCookie(httpResponse, SessionService.USER_COOKIE,
                    outcome.sessionToken(), properties.security().sessionTtlSeconds());
        }
        log.info("auth login email={} ok={}", request.email(), outcome.body().get("ok"));
        return outcome.body();
    }

    @GetMapping("/api/auth/session")
    public Map<String, Object> sessionGet(HttpServletRequest request) {
        return authService.session(sessionService.extractToken(request, SessionService.USER_COOKIE));
    }

    @PostMapping("/api/auth/session")
    public Map<String, Object> sessionPost(@RequestBody(required = false) SessionRequest body,
                                           HttpServletRequest request) {
        var token = sessionService.extractToken(request, SessionService.USER_COOKIE);
        if ((token == null || token.isBlank()) && body != null) {
            token = body.anyToken();
        }
        return authService.session(token);
    }

    @PostMapping("/api/auth/logout")
    public Map<String, Object> logout(HttpServletRequest request, HttpServletResponse response) {
        var result = authService.logout(sessionService.extractToken(request, SessionService.USER_COOKIE));
        sessionService.clearSessionCookie(response, SessionService.USER_COOKIE);
        return result;
    }

    @PostMapping("/api/auth/change-password")
    public Map<String, Object> changePassword(@CurrentUser UserPrincipal user,
                                              @RequestBody ChangePasswordRequest request) {
        var result = authService.changePassword(user.id(), request);
        log.info("auth change-password userId={} ok={}", user.id(), result.get("ok"));
        return result;
    }

    @DeleteMapping("/api/user/preferences")
    public Map<String, Object> clearPreferences(@CurrentUser UserPrincipal user) {
        var result = authService.clearPreferences(user.id());
        log.info("auth clear-preferences userId={} ok={}", user.id(), result.get("ok"));
        return result;
    }

    private String clientId(HttpServletRequest request) {
        var forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) {
            return forwarded.split(",", 2)[0].trim();
        }
        var remote = request.getRemoteAddr();
        return remote == null || remote.isBlank() ? "local" : remote;
    }
}
