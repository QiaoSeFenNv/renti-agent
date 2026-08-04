package com.renti.agent.modules.user.application;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.Map;

import com.renti.agent.infrastructure.persistence.entity.UserLlmQuotaEntity;
import com.renti.agent.infrastructure.persistence.repository.UserLlmQuotaRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * 平台 LLM 调用额度（按次计）。规则：
 * - totalQuota < 0 表示不限制（默认）：仍然累计 usedCount 便于观察用量，但永不拦截；
 * - totalQuota >= 0 时按次硬限制，额度耗尽调用方必须降级为无 LLM 路径；
 * - 用户自备 LLM Key 不消耗、不受限；管理员可在控制台按账号调整。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class LlmQuotaService {

    /** 默认不限制；后续要收紧时由管理员按账号设置具体额度 */
    public static final int DEFAULT_TOTAL_QUOTA = -1;

    private final UserLlmQuotaRepository repository;

    /** 记录并检查一次调用；true=放行（无限制或扣减成功），false=额度不足（调用方必须降级） */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public boolean tryConsume(Long userId) {
        if (userId == null || userId <= 0) {
            return false;
        }
        var entity = getOrCreate(userId);
        var unlimited = entity.getTotalQuota() < 0;
        if (!unlimited && entity.getUsedCount() >= entity.getTotalQuota()) {
            return false;
        }
        entity.setUsedCount(entity.getUsedCount() + 1);
        entity.setUpdatedAt(OffsetDateTime.now());
        repository.save(entity);
        return true;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> quotaPayload(Long userId) {
        var entity = userId == null ? null : repository.findByUserId(userId).orElse(null);
        int total = entity == null ? DEFAULT_TOTAL_QUOTA : entity.getTotalQuota();
        int used = entity == null ? 0 : entity.getUsedCount();
        var unlimited = total < 0;
        var body = new LinkedHashMap<String, Object>();
        body.put("total", total);
        body.put("used", used);
        body.put("unlimited", unlimited);
        body.put("remaining", unlimited ? -1 : Math.max(0, total - used));
        return body;
    }

    /** 管理端设置总额度（负数=不限制）；resetUsed=true 同时清零已用 */
    @Transactional
    public Map<String, Object> setQuota(Long userId, Integer total, boolean resetUsed) {
        var entity = getOrCreate(userId);
        if (total != null) {
            entity.setTotalQuota(total < 0 ? -1 : Math.min(total, 1_000_000));
        }
        if (resetUsed) {
            entity.setUsedCount(0);
        }
        entity.setUpdatedAt(OffsetDateTime.now());
        repository.save(entity);
        log.info("llm quota set userId={} total={} resetUsed={}", userId, entity.getTotalQuota(), resetUsed);
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("quota", quotaPayload(userId));
        return body;
    }

    private UserLlmQuotaEntity getOrCreate(Long userId) {
        return repository.findByUserId(userId).orElseGet(() -> {
            var entity = new UserLlmQuotaEntity();
            entity.setUserId(userId);
            entity.setTotalQuota(DEFAULT_TOTAL_QUOTA);
            entity.setUsedCount(0);
            return entity;
        });
    }
}
