package com.renti.agent.modules.auth.application;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.Map;

import com.renti.agent.infrastructure.persistence.entity.InviteCodeEntity;
import com.renti.agent.infrastructure.persistence.repository.InviteCodeRepository;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 邀请码服务：已登录用户生成邀请码（每日限额）、查询自己的邀请码、
 * 校验并消费邀请码供注册使用。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class InviteCodeService {

    /** 每日可生成上限 */
    public static final int DAILY_LIMIT = 3;
    /** 邀请码有效期（天） */
    private static final long TTL_DAYS = 30;

    private final InviteCodeRepository inviteCodeRepository;
    private final IntegrationSettingsService integrationSettings;

    /** 注册是否要求邀请码（后台 auth.inviteRequired 控制） */
    public boolean inviteRequired() {
        return integrationSettings.auth().inviteRequired();
    }

    /** 生成一个新的邀请码（每日限额内） */
    @Transactional
    public Map<String, Object> generate(Long userId) {
        var body = new LinkedHashMap<String, Object>();

        var now = OffsetDateTime.now();
        var startOfDay = now.toLocalDate().atStartOfDay().atOffset(now.getOffset());
        var todayCount = inviteCodeRepository.countByCreatorUserIdAndCreatedAtGreaterThanEqual(userId, startOfDay);
        if (todayCount >= DAILY_LIMIT) {
            body.put("ok", false);
            body.put("code", "daily_limit_reached");
            body.put("summary", "今日邀请码已达上限（" + DAILY_LIMIT + " 个），请明天再来。");
            return body;
        }

        var entity = new InviteCodeEntity();
        entity.setCreatorUserId(userId);
        entity.setCode(generateCode());
        entity.setExpiresAt(now.plusDays(TTL_DAYS));
        inviteCodeRepository.save(entity);

        body.put("ok", true);
        body.put("code", entity.getCode());
        body.put("remainingToday", (int) (DAILY_LIMIT - todayCount - 1));
        log.info("user {} generated invite code", userId);
        return body;
    }

    /** 当前用户的有效邀请码列表 */
    @Transactional(readOnly = true)
    public Map<String, Object> list(Long userId) {
        var rows = inviteCodeRepository
                .findByCreatorUserIdAndUsedByUserIdIsNullOrderByCreatedAtDesc(userId);
        var codes = rows.stream().limit(50).map(this::toView).toList();

        var now = OffsetDateTime.now();
        var available = inviteCodeRepository.countByCreatorUserIdAndUsedByUserIdIsNullAndExpiresAtAfter(userId, now);
        var todayCount = inviteCodeRepository.countByCreatorUserIdAndCreatedAtGreaterThanEqual(
                userId, now.toLocalDate().atStartOfDay().atOffset(now.getOffset()));

        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("codes", codes);
        body.put("remainingToday", Math.max(0, DAILY_LIMIT - todayCount));
        body.put("available", (int) Math.max(0, available));
        return body;
    }

    /** 校验邀请码：返回未使用的实体；无效则返回 null（由调用方决定是否阻止注册） */
    @Transactional(readOnly = true)
    public InviteCodeEntity findValid(String code) {
        var value = code == null ? "" : code.strip();
        if (value.isEmpty()) {
            return null;
        }
        var entity = inviteCodeRepository.findByCode(value).orElse(null);
        if (entity == null || entity.getUsedAt() != null || entity.getUsedByUserId() != null) {
            return null;
        }
        if (entity.getExpiresAt() != null && entity.getExpiresAt().isBefore(OffsetDateTime.now())) {
            return null;
        }
        return entity;
    }

    /** 注册成功后标记邀请码已使用 */
    @Transactional
    public void markUsed(InviteCodeEntity entity, Long userId) {
        entity.setUsedByUserId(userId);
        entity.setUsedAt(OffsetDateTime.now());
        inviteCodeRepository.save(entity);
    }

    private String generateCode() {
        // 8 字符大写字母 + 数字，不包含易混淆字符
        String alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        var random = new java.security.SecureRandom();
        var sb = new StringBuilder();
        for (int i = 0; i < 8; i++) {
            sb.append(alphabet.charAt(random.nextInt(alphabet.length())));
        }
        return sb.toString();
    }

    private Map<String, Object> toView(InviteCodeEntity entity) {
        var view = new LinkedHashMap<String, Object>();
        view.put("id", entity.getId());
        view.put("code", entity.getCode());
        view.put("createdAt", entity.getCreatedAt().toEpochSecond());
        view.put("expiresAt", entity.getExpiresAt() == null ? null : entity.getExpiresAt().toEpochSecond());
        view.put("used", entity.getUsedAt() != null);
        return view;
    }
}