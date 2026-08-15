package com.renti.agent.modules.auth.application.dto;

/** 登录请求。turnstileToken 为 Cloudflare Turnstile 人机校验令牌（替换图形验证码）。 */
public record LoginRequest(String email, String password, String captchaId, String captchaCode, String turnstileToken) {
}
