package com.renti.agent.modules.feedback.api;

import java.util.Map;

import com.renti.agent.common.annotation.CurrentUser;
import com.renti.agent.modules.auth.application.UserPrincipal;
import com.renti.agent.modules.feedback.application.FeedbackService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 用户反馈接口：提交/查看/删除自己的反馈。路径受用户会话保护（/api/user/* 前缀）。
 */
@Slf4j
@RestController
@RequestMapping("/api/user/feedbacks")
@RequiredArgsConstructor
public class FeedbackController {

    private final FeedbackService feedbackService;

    @PostMapping
    public Map<String, Object> create(@CurrentUser UserPrincipal user,
                                      @RequestBody(required = false) Map<String, Object> payload) {
        return feedbackService.createPayload(user.id(), payload);
    }

    @GetMapping
    public Map<String, Object> listMine(@CurrentUser UserPrincipal user) {
        return feedbackService.userListPayload(user.id());
    }

    @DeleteMapping("/{id}")
    public Map<String, Object> deleteMine(@CurrentUser UserPrincipal user, @PathVariable Long id) {
        return feedbackService.deleteMinePayload(user.id(), id);
    }
}
