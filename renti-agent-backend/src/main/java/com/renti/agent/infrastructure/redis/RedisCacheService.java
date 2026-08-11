package com.renti.agent.infrastructure.redis;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * Redis JSON 缓存门面：读未命中/序列化失败/实例故障一律返回空，写失败静默忽略。
 *
 * <p>调用方按「拿到就用、拿不到就走原路径」编写，缓存层任何问题都不会让业务失败——
 * 这是用一堆免费小实例攒集群的前提。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class RedisCacheService {

    private final RedisShardRouter router;
    private final ObjectMapper objectMapper;

    public boolean enabled() {
        return router.enabled();
    }

    /** 读缓存并反序列化；未命中或任何异常都返回 null */
    public <T> T get(String key, TypeReference<T> type) {
        if (!router.enabled()) {
            return null;
        }
        var fullKey = fullKey(key);
        var raw = router.onKey(fullKey, transport -> transport.get(fullKey));
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return objectMapper.readValue(raw, type);
        } catch (Exception exception) {
            log.debug("Redis 缓存反序列化失败，按未命中处理：{}", exception.getMessage());
            return null;
        }
    }

    /** 写缓存（带 TTL 秒）；失败静默忽略 */
    public void put(String key, Object value, long ttlSeconds) {
        if (!router.enabled() || value == null || ttlSeconds <= 0) {
            return;
        }
        String payload;
        try {
            payload = objectMapper.writeValueAsString(value);
        } catch (Exception exception) {
            log.debug("Redis 缓存序列化失败，跳过写入：{}", exception.getMessage());
            return;
        }
        var fullKey = fullKey(key);
        router.onKey(fullKey, transport -> {
            transport.setex(fullKey, ttlSeconds, payload);
            return true;
        });
    }

    /** 删除单个键（配置变更导致缓存失效时用） */
    public void evict(String key) {
        if (!router.enabled()) {
            return;
        }
        var fullKey = fullKey(key);
        router.onKey(fullKey, transport -> {
            transport.del(fullKey);
            return true;
        });
    }

    /** 业务键 → 带前缀的完整键 */
    private String fullKey(String key) {
        return router.keyPrefix() + key;
    }

    /** 把任意长文本（提示词、请求参数）压成定长键片段 */
    public static String digest(String value) {
        try {
            var bytes = MessageDigest.getInstance("SHA-256")
                    .digest((value == null ? "" : value).getBytes(StandardCharsets.UTF_8));
            // 16 个十六进制字符（64 bit）足以避免缓存键碰撞，又不会让键过长
            return HexFormat.of().formatHex(bytes).substring(0, 16);
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 unavailable", exception);
        }
    }
}
