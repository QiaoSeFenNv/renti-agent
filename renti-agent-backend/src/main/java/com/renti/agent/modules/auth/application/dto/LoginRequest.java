package com.renti.agent.modules.auth.application.dto;

/** 登录请求 */
public record LoginRequest(String email, String password, String captchaId, String captchaCode) {
}
