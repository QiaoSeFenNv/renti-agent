package com.renti.agent.modules.auth.api;

import java.util.Map;

import com.renti.agent.common.annotation.CurrentUser;
import com.renti.agent.modules.auth.application.InviteCodeService;
import com.renti.agent.modules.auth.application.UserPrincipal;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 邀请码接口（需登录）：生成邀请码、查看我的邀请码。
 * 生成受每日限额控制，注册时在 AuthController /api/auth/register 校验。
 */
@Slf4j
@RestController
@RequiredArgsConstructor
public class InviteCodeController {

    private final InviteCodeService inviteCodeService;

    /** 生成一个新邀请码（今日已达上限则返回错误） */
    @PostMapping("/api/auth/invite-codes")
    public Map<String, Object> generate(@CurrentUser UserPrincipal user) {
        var result = inviteCodeService.generate(user.id());
        log.info("user {} generated invite code ok={}", user.id(), result.get("ok"));
        return result;
    }

    /** 我的有效邀请码列表 + 今日剩余额度 */
    @GetMapping("/api/auth/invite-codes")
    public Map<String, Object> list(@CurrentUser UserPrincipal user) {
        return inviteCodeService.list(user.id());
    }
}