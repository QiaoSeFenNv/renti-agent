package com.renti.agent.modules.platform.application;

import java.awt.Color;
import java.awt.Font;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import com.wf.captcha.SpecCaptcha;
import com.wf.captcha.base.Captcha;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * 图形验证码：生成 + 校验，一次性、短 TTL，存于进程内（单实例部署）。防爆破。
 * 用 easy-captcha 自绘 SpecCaptcha（字符+干扰线+噪点），比纯前端验证码抗 OCR。
 * UUID 下发、登录时凭 id 取回一次性校验（取走即删），5 分钟过期。
 */
@Slf4j
@Service
public class CaptchaService {

    private static final long TTL_SECONDS = 5 * 60;
    private static final int LENGTH = 4;

    private final ConcurrentHashMap<String, Entry> store = new ConcurrentHashMap<>();

    private record Entry(String code, long expiresAt) {
    }

    public Map<String, String> generate() {
        var captcha = new SpecCaptcha(130, 48, LENGTH);
        captcha.setFont(new Font("Arial", Font.BOLD | Font.ITALIC, 36));
        captcha.setCharType(Captcha.TYPE_DEFAULT);
        var id = UUID.randomUUID().toString();
        store.put(id, new Entry(captcha.text().toLowerCase(), System.currentTimeMillis() + TTL_SECONDS * 1000));
        var body = new LinkedHashMap<String, String>();
        body.put("captchaId", id);
        body.put("captchaImage", captcha.toBase64());
        return body;
    }

    public boolean verify(String captchaId, String inputCode) {
        if (captchaId == null || captchaId.isBlank() || inputCode == null || inputCode.isBlank()) {
            return false;
        }
        var entry = store.remove(captchaId);
        if (entry == null || System.currentTimeMillis() > entry.expiresAt) {
            return false;
        }
        return entry.code.equals(inputCode.strip().toLowerCase());
    }
}