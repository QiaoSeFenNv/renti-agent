package com.renti.agent.infrastructure.redis;

import java.time.Duration;

import io.lettuce.core.RedisClient;
import io.lettuce.core.SetArgs;
import io.lettuce.core.api.StatefulRedisConnection;

/**
 * lettuce 原生 RESP 通道：用于自建 Redis 或 6379 端口可达的托管实例。
 * 比 REST 少一层 HTTP 开销，但需要网络放行 Redis 端口。
 */
public class RespRedisTransport implements RedisTransport {

    private final RedisClient client;
    private final StatefulRedisConnection<String, String> connection;

    public RespRedisTransport(RedisClient client, StatefulRedisConnection<String, String> connection) {
        this.client = client;
        this.connection = connection;
    }

    @Override
    public String get(String key) {
        return connection.sync().get(key);
    }

    @Override
    public void setex(String key, long ttlSeconds, String value) {
        connection.sync().setex(key, ttlSeconds, value);
    }

    @Override
    public boolean setNxEx(String key, String value, long ttlSeconds) {
        // 未抢到时 lettuce 返回 null；命令失败会直接抛异常，二者不会混淆
        return connection.sync().set(key, value, SetArgs.Builder.nx().ex(ttlSeconds)) != null;
    }

    @Override
    public long incr(String key) {
        var value = connection.sync().incr(key);
        return value == null ? 0L : value;
    }

    @Override
    public void expire(String key, long ttlSeconds) {
        connection.sync().expire(key, ttlSeconds);
    }

    @Override
    public void del(String key) {
        connection.sync().del(key);
    }

    @Override
    public String ping() {
        return connection.sync().ping();
    }

    @Override
    public long dbsize() {
        var value = connection.sync().dbsize();
        return value == null ? 0L : value;
    }

    @Override
    public void flushdb() {
        connection.sync().flushdb();
    }

    @Override
    public String infoMemory() {
        return connection.sync().info("memory");
    }

    @Override
    public void close() {
        connection.close();
        client.shutdown(Duration.ZERO, Duration.ofSeconds(2));
    }
}
