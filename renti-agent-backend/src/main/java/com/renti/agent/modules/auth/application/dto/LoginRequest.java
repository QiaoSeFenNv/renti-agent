package com.renti.agent.modules.auth.application.dto;

/** 登录请求。turnstileToken 为 hCaptcha 人机校验令牌。 */
public record LoginRequest(String email, String password, String turnstileToken) {
}
