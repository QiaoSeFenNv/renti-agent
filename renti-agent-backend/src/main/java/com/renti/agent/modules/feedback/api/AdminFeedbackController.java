package com.renti.agent.modules.feedback.api;

import java.util.Map;

import com.renti.agent.modules.feedback.application.FeedbackService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 管理端反馈管理：列表、未读数、标记已读、删除。路径受管理员会话保护。
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/feedbacks")
@RequiredArgsConstructor
public class AdminFeedbackController {

    private final FeedbackService feedbackService;

    @GetMapping
    public Map<String, Object> list() {
        return feedbackService.adminListPayload();
    }

    @GetMapping("/unread-count")
    public Map<String, Object> unreadCount() {
        return feedbackService.adminUnreadCountPayload();
    }

    @PostMapping("/read-all")
    public Map<String, Object> markAllRead() {
        return feedbackService.markAllReadPayload();
    }

    @PostMapping("/{id}/read")
    public Map<String, Object> markRead(@PathVariable Long id) {
        return feedbackService.markReadPayload(id);
    }

    @DeleteMapping("/{id}")
    public Map<String, Object> delete(@PathVariable Long id) {
        return feedbackService.adminDeletePayload(id);
    }
}
