package com.renti.agent.infrastructure.redis;

/**
 * Redis 命令通道。两种实现：
 * <ul>
 *   <li>{@link RestRedisTransport}：Upstash HTTPS REST（443 端口），用于原生 6379 端口被网络封禁的环境；</li>
 *   <li>{@link RespRedisTransport}：lettuce 原生 RESP 协议，用于自建 / 端口可达的 Redis。</li>
 * </ul>
 *
 * <p>只声明本项目真正用到的命令。任何通道故障都以 RuntimeException 抛出，
 * 由 {@link RedisShardRouter} 统一捕获并按「缓存未命中」处理。</p>
 */
public interface RedisTransport extends AutoCloseable {

    /** 取值；键不存在返回 null */
    String get(String key);

    /** 写值并设置过期秒数 */
    void setex(String key, long ttlSeconds, String value);

    /**
     * SET NX EX：仅当键不存在时写入。
     *
     * @return true = 抢到；false = 已被占用。通道故障时抛异常（与 false 区分开，
     *         调用方才能实现「故障放行、占用阻塞」）
     */
    boolean setNxEx(String key, String value, long ttlSeconds);

    /** 自增并返回新值 */
    long incr(String key);

    /** 设置过期秒数 */
    void expire(String key, long ttlSeconds);

    /** 删除键 */
    void del(String key);

    /** 探活，正常返回 PONG */
    String ping();

    /** 当前库的键总数 */
    long dbsize();

    /** 清空当前库所有键 */
    void flushdb();

    /** INFO memory 原文（用于回显内存水位） */
    String infoMemory();

    @Override
    void close();
}
