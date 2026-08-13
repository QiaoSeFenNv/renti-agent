package com.renti.agent.modules.platform.api;

import java.util.Map;

import com.renti.agent.modules.platform.application.CaptchaService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 图形验证码：后台/前台登录共用。GET /api/admin/captcha（后台）与 GET /api/auth/captcha（前台），均无需登录。
 */
@RestController
@RequiredArgsConstructor
public class CaptchaController {

    private final CaptchaService captchaService;

    @GetMapping("/api/admin/captcha")
    public Map<String, String> adminCaptcha() {
        return captchaService.generate();
    }

    @GetMapping("/api/auth/captcha")
    public Map<String, String> authCaptcha() {
        return captchaService.generate();
    }
}