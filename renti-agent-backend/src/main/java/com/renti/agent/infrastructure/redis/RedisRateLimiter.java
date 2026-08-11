package com.renti.agent.infrastructure.redis;

import java.time.Instant;
import java.time.temporal.ChronoUnit;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * 基于 Redis 的固定窗口限流与分布式锁。
 *
 * <p><b>故障时放行</b>：Redis 不可用时 {@link #allow} 与 {@link #tryLock} 都返回 true——
 * 宁可短暂失去限流保护，也不能因为缓存层故障把正常业务拒之门外。需要严格配额保护的场景
 * 不应只依赖本类。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class RedisRateLimiter {

    private final RedisShardRouter router;

    /**
     * 固定窗口限流：同一 scope 在当前整分钟内最多 limit 次。
     *
     * @return 允许通过则 true；超限返回 false；Redis 未启用或故障时一律 true
     */
    public boolean allow(String scope, int limit) {
        if (!router.enabled() || limit <= 0) {
            return true;
        }
        var minute = Instant.now().truncatedTo(ChronoUnit.MINUTES).getEpochSecond();
        var key = router.keyPrefix() + "rl:" + scope + ":" + minute;
        var count = router.onKey(key, transport -> {
            var value = transport.incr(key);
            if (value == 1L) {
                // 首次计数时设过期，窗口结束自动清理
                transport.expire(key, 120);
            }
            return value;
        });
        if (count == null) {
            return true;
        }
        if (count > limit) {
            log.warn("限流触发：{} 本分钟已达 {} 次（上限 {}）", scope, count, limit);
            return false;
        }
        return true;
    }

    /**
     * 尝试加锁（SET NX EX）：避免同一任务在多线程/多实例下重复执行。锁自带 TTL，持有者崩溃也会自动释放。
     *
     * @return 抢到锁返回 true；确认被他人占用返回 false；Redis 未启用或实例故障时返回 true（不阻塞业务）
     */
    public boolean tryLock(String name, long ttlSeconds) {
        if (!router.enabled()) {
            return true;
        }
        var key = router.keyPrefix() + "lock:" + name;
        // 通道层把「未抢到」（返回 false）与「故障」（抛异常 → onKey 返回 null）分开，
        // 故障时按放行处理，不会让缓存层的问题变成业务阻塞。
        var acquired = router.onKey(key, transport ->
                transport.setNxEx(key, String.valueOf(Instant.now().getEpochSecond()), Math.max(1, ttlSeconds)));
        return acquired == null || acquired;
    }

    /** 释放锁；失败静默忽略（锁自带 TTL，最坏情况等它过期） */
    public void unlock(String name) {
        if (!router.enabled()) {
            return;
        }
        var key = router.keyPrefix() + "lock:" + name;
        router.onKey(key, transport -> {
            transport.del(key);
            return true;
        });
    }
}
