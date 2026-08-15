package com.renti.agent.modules.auth.application;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.renti.agent.infrastructure.redis.RedisShardRouter;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * 邀请码服务（Redis 版）：邀请码存入 Redis 并设 1 天 TTL 自动过期。
 * 每日限额通过 Redis INCR 计数，过期自动归零。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class InviteCodeService {

    public static final int DAILY_LIMIT = 3;
    private static final long CODE_TTL_SECONDS = 86400;

    private static final String PREFIX_CODE = "invite:code:";
    private static final String PREFIX_DAILY = "invite:daily:";
    private static final String PREFIX_USER = "invite:user:";

    private final RedisShardRouter router;
    private final IntegrationSettingsService integrationSettings;
    private final ObjectMapper objectMapper;

    public boolean inviteRequired() {
        return integrationSettings.auth().inviteRequired();
    }

    public Map<String, Object> generate(Long userId) {
        var body = new LinkedHashMap<String, Object>();
        var dailyKey = PREFIX_DAILY + userId + ":" + LocalDate.now();
        Long count = router.onKey(dailyKey, transport -> transport.incr(dailyKey));
        if (count == null) {
            log.warn("Redis 不可用，跳过每日限额检查");
        } else {
            if (count == 1) {
                router.onKey(dailyKey, transport -> { transport.expire(dailyKey, CODE_TTL_SECONDS); return null; });
            }
            if (count > DAILY_LIMIT) {
                body.put("ok", false);
                body.put("code", "daily_limit_reached");
                body.put("summary", "今日邀请码已达上限（" + DAILY_LIMIT + " 个），请明天再来。");
                return body;
            }
        }

        var code = generateCode();
        var codeKey = PREFIX_CODE + code;
        var payload = Map.of("userId", userId, "createdAt", System.currentTimeMillis());
        try {
            var json = objectMapper.writeValueAsString(payload);
            router.onKey(codeKey, transport -> { transport.setex(codeKey, CODE_TTL_SECONDS, json); return null; });
        } catch (Exception e) {
            log.error("邀请码序列化失败", e);
            body.put("ok", false);
            body.put("code", "internal_error");
            body.put("summary", "生成邀请码失败，请稍后重试。");
            return body;
        }

        appendToUserList(userId, code);
        var remaining = count == null ? DAILY_LIMIT : Math.max(0, DAILY_LIMIT - count.intValue());
        body.put("ok", true);
        body.put("code", code);
        body.put("remainingToday", (int) remaining);
        log.info("user {} generated invite code, remaining today={}", userId, remaining);
        return body;
    }

    public Map<String, Object> list(Long userId) {
        var userKey = PREFIX_USER + userId;
        var raw = router.onKey(userKey, transport -> transport.get(userKey));
        var codes = new ArrayList<Map<String, Object>>();
        if (raw != null && !raw.isBlank()) {
            try {
                var all = objectMapper.readValue(raw, new TypeReference<List<Map<String, Object>>>() {});
                for (var entry : all) {
                    var code = str(entry.get("code"));
                    if (code.isEmpty()) continue;
                    var codeKey = PREFIX_CODE + code;
                    var exists = router.onKey(codeKey, transport -> transport.get(codeKey));
                    if (exists != null) {
                        codes.add(Map.of("code", code, "createdAt", entry.get("createdAt"),
                                "expiresAt", entry.get("expiresAt"), "used", false));
                    }
                }
            } catch (Exception e) {
                log.warn("解析邀请码用户列表失败: {}", e.getMessage());
            }
        }

        var dailyKey = PREFIX_DAILY + userId + ":" + LocalDate.now();
        Long todayCount = router.onKey(dailyKey, transport -> {
            var val = transport.get(dailyKey);
            return val == null ? 0L : Long.parseLong(val);
        });

        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("codes", codes);
        body.put("remainingToday", Math.max(0, DAILY_LIMIT - (todayCount == null ? 0 : todayCount.intValue())));
        body.put("available", (int) codes.size());
        return body;
    }

    public String findValidUserId(String code) {
        var value = code == null ? "" : code.strip();
        if (value.isEmpty()) return null;
        var codeKey = PREFIX_CODE + value;
        var raw = router.onKey(codeKey, transport -> transport.get(codeKey));
        if (raw == null || raw.isBlank()) return null;
        try {
            var payload = objectMapper.readValue(raw, new TypeReference<Map<String, Object>>() {});
            var userId = payload.get("userId");
            return userId == null ? null : String.valueOf(userId);
        } catch (Exception e) {
            return null;
        }
    }

    public void markUsed(String code) {
        if (code == null || code.isBlank()) return;
        var codeKey = PREFIX_CODE + code.strip();
        router.onKey(codeKey, transport -> { transport.del(codeKey); return null; });
    }

    private void appendToUserList(Long userId, String code) {
        var userKey = PREFIX_USER + userId;
        var now = System.currentTimeMillis() / 1000;
        var entry = new LinkedHashMap<String, Object>();
        entry.put("code", code);
        entry.put("createdAt", now);
        entry.put("expiresAt", now + CODE_TTL_SECONDS);

        router.onKey(userKey, transport -> {
            var raw = transport.get(userKey);
            List<Map<String, Object>> list;
            if (raw != null && !raw.isBlank()) {
                try {
                    list = objectMapper.readValue(raw, new TypeReference<List<Map<String, Object>>>() {});
                } catch (Exception e) { list = new ArrayList<>(); }
            } else { list = new ArrayList<>(); }
            list.add(entry);
            if (list.size() > 50) list = list.subList(list.size() - 50, list.size());
            try {
                transport.setex(userKey, CODE_TTL_SECONDS * 2, objectMapper.writeValueAsString(list));
            } catch (Exception e) {
                log.warn("序列化邀请码用户列表失败", e);
            }
            return null;
        });
    }

    private String generateCode() {
        String alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        var random = new java.security.SecureRandom();
        var sb = new StringBuilder();
        for (int i = 0; i < 8; i++) { sb.append(alphabet.charAt(random.nextInt(alphabet.length()))); }
        return sb.toString();
    }

    private static String str(Object value) { return value == null ? "" : String.valueOf(value).trim(); }
}
