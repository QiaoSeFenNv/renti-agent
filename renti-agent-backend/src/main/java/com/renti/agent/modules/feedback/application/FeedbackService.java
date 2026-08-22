package com.renti.agent.modules.feedback.application;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.infrastructure.persistence.entity.FeedbackEntity;
import com.renti.agent.infrastructure.persistence.entity.UserEntity;
import com.renti.agent.infrastructure.persistence.repository.FeedbackRepository;
import com.renti.agent.infrastructure.persistence.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 用户意见反馈：用户端提交/查看/删除自己的，管理端查看、标记已读、删除。
 * 响应结构对齐 NotificationService 的风格（ok + 列表 + 计数）。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class FeedbackService {

    /** 反馈内容长度上限 */
    private static final int CONTENT_LIMIT = 500;

    private final FeedbackRepository feedbackRepository;
    private final UserRepository userRepository;

    // -------------------------------------------------------------------- user

    /** POST /api/user/feedbacks */
    @Transactional
    public Map<String, Object> createPayload(Long userId, Map<String, Object> payload) {
        var raw = payload == null ? null : payload.get("content");
        var content = raw == null ? "" : String.valueOf(raw).strip();
        var body = new LinkedHashMap<String, Object>();
        if (content.isEmpty()) {
            body.put("ok", false);
            body.put("code", "invalid_input");
            body.put("summary", "反馈内容不能为空。");
            body.put("fieldErrors", Map.of("content", "请填写反馈内容。"));
            return body;
        }
        if (content.length() > CONTENT_LIMIT) {
            content = content.substring(0, CONTENT_LIMIT);
        }
        var feedback = new FeedbackEntity();
        feedback.setUserId(userId);
        feedback.setContent(content);
        feedbackRepository.save(feedback);
        log.info("feedback create id={} userId={}", feedback.getId(), userId);
        body.put("ok", true);
        body.put("summary", "反馈已提交，感谢你的建议！");
        body.put("feedback", toMap(feedback, null));
        return body;
    }

    /** GET /api/user/feedbacks：用户自己的反馈（含已读状态） */
    @Transactional(readOnly = true)
    public Map<String, Object> userListPayload(Long userId) {
        var rows = new ArrayList<Map<String, Object>>();
        for (FeedbackEntity item : feedbackRepository.findByUserIdOrderByCreatedAtDescIdDesc(userId)) {
            rows.add(toMap(item, null));
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("feedbacks", rows);
        body.put("total", rows.size());
        return body;
    }

    /** DELETE /api/user/feedbacks/{id}：只能删自己的 */
    @Transactional
    public Map<String, Object> deleteMinePayload(Long userId, Long feedbackId) {
        var feedback = feedbackRepository.findById(feedbackId)
                .filter(item -> item.getUserId().equals(userId))
                .orElse(null);
        if (feedback == null) {
            return error("not_found", "反馈不存在。");
        }
        feedbackRepository.delete(feedback);
        log.info("feedback delete id={} userId={}", feedbackId, userId);
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("deleted", true);
        body.put("summary", "反馈已删除。");
        return body;
    }

    // ------------------------------------------------------------------- admin

    /** GET /api/admin/feedbacks */
    @Transactional(readOnly = true)
    public Map<String, Object> adminListPayload() {
        var nickByUserId = nicknames();
        var rows = new ArrayList<Map<String, Object>>();
        for (FeedbackEntity item : feedbackRepository.findAllByOrderByCreatedAtDescIdDesc()) {
            rows.add(toMap(item, nickByUserId.get(item.getUserId())));
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("feedbacks", rows);
        body.put("unreadCount", feedbackRepository.countByReadFalse());
        body.put("total", rows.size());
        return body;
    }

    /** GET /api/admin/feedbacks/unread-count：侧边栏红点用 */
    @Transactional(readOnly = true)
    public Map<String, Object> adminUnreadCountPayload() {
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("unreadCount", feedbackRepository.countByReadFalse());
        return body;
    }

    /** POST /api/admin/feedbacks/{id}/read */
    @Transactional
    public Map<String, Object> markReadPayload(Long feedbackId) {
        var feedback = feedbackRepository.findById(feedbackId).orElse(null);
        if (feedback == null) {
            return error("not_found", "反馈不存在。");
        }
        markRead(feedback);
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("summary", "反馈已标记为已读。");
        body.put("unreadCount", feedbackRepository.countByReadFalse());
        return body;
    }

    /** POST /api/admin/feedbacks/read-all */
    @Transactional
    public Map<String, Object> markAllReadPayload() {
        for (FeedbackEntity item : feedbackRepository.findAllByOrderByCreatedAtDescIdDesc()) {
            if (!item.isRead()) {
                markRead(item);
            }
        }
        log.info("feedback mark-all-read by admin");
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("summary", "全部反馈已标记为已读。");
        body.put("unreadCount", 0L);
        return body;
    }

    /** DELETE /api/admin/feedbacks/{id} */
    @Transactional
    public Map<String, Object> adminDeletePayload(Long feedbackId) {
        if (!feedbackRepository.existsById(feedbackId)) {
            return error("not_found", "反馈不存在。");
        }
        feedbackRepository.deleteById(feedbackId);
        log.info("feedback admin delete id={}", feedbackId);
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("deleted", true);
        body.put("summary", "反馈已删除。");
        body.put("unreadCount", feedbackRepository.countByReadFalse());
        return body;
    }

    // ------------------------------------------------------------------ helpers

    private void markRead(FeedbackEntity feedback) {
        if (feedback.isRead()) {
            return;
        }
        feedback.setRead(true);
        feedback.setReadAt(OffsetDateTime.now());
        feedback.setUpdatedAt(OffsetDateTime.now());
        feedbackRepository.save(feedback);
    }

    private Map<Long, String> nicknames() {
        var result = new HashMap<Long, String>();
        for (UserEntity user : userRepository.findAll()) {
            var display = user.getNickname() == null || user.getNickname().isBlank()
                    ? user.getEmail() : user.getNickname();
            result.put(user.getId(), display);
        }
        return result;
    }

    private Map<String, Object> toMap(FeedbackEntity entity, String nicknameOverride) {
        var row = new LinkedHashMap<String, Object>();
        row.put("id", entity.getId());
        row.put("userId", entity.getUserId());
        row.put("content", entity.getContent());
        row.put("isRead", entity.isRead());
        row.put("readAt", entity.getReadAt());
        row.put("createdAt", entity.getCreatedAt());
        row.put("updatedAt", entity.getUpdatedAt());
        if (nicknameOverride != null) {
            row.put("userNickname", nicknameOverride);
        }
        return row;
    }

    private LinkedHashMap<String, Object> error(String code, String summary) {
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", false);
        body.put("code", code);
        body.put("summary", summary);
        return body;
    }
}
