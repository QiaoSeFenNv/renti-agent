package com.renti.agent.modules.auth.application.dto;

/** 注册请求：邮箱 + 昵称 + 密码 + 邀请码（auth.inviteRequired 开启时必填）。 */
public record RegisterRequest(String email, String password, String nickname, String inviteCode) {
}