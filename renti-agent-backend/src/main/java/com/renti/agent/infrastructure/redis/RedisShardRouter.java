package com.renti.agent.infrastructure.redis;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.SortedMap;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import io.lettuce.core.RedisClient;
import io.lettuce.core.RedisURI;
import io.lettuce.core.resource.ClientResources;
import io.lettuce.core.resource.DnsResolvers;
import jakarta.annotation.PreDestroy;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

/**
 * Redis 分片路由：把 key 按一致性哈希分布到配置中心里的 N 个小实例上（Upstash 免费库容量有限，
 * 分片后容量与带宽按实例数叠加）。增删实例只迁移约 1/N 的 key，其余缓存照常命中。
 *
 * <p><b>哈希算法必须与 Python 侧 app/redis_shard.py 逐字节一致</b>：md5 前 4 字节（大端）作为环上位置，
 * 每实例 {@value #VNODES} 个虚拟节点（虚拟节点名为 {@code name#i}）；key 用同样方式定位，
 * 顺时针取第一个节点。不能改用 String.hashCode()——Java 与 Python 的内置 hash 不同
 * （且 Python 的还按进程随机化），两边会读写到不同实例。</p>
 *
 * <p><b>通道选择</b>：Upstash 主机默认走 HTTPS REST（443），因为很多网络封禁 6379 出站；
 * 其余主机走 lettuce 原生协议。可用实例配置里的 {@code transport} 字段（auto/rest/resp）强制指定。</p>
 *
 * <p>Redis 是可失去的热层：实例连不上时本类返回 null，由调用方按「缓存未命中」处理，
 * 业务回落原有路径（PG / 直连上游），不因缓存故障中断。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class RedisShardRouter {

    /** 每个实例的虚拟节点数：足够让 4 个实例的分布偏差控制在个位数百分比 */
    private static final int VNODES = 100;

    private final IntegrationSettingsService settings;
    private final ObjectMapper objectMapper;

    /** REST 通道共享的 HTTP 客户端（HTTP/2；HttpURLConnection 对 Upstash 会被 Connection reset） */
    private final java.net.http.HttpClient restHttpClient = java.net.http.HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .build();

    /**
     * 所有 RESP 实例共享一套线程资源；DNS 用 JVM 默认解析器——
     * Netty 自带解析器在本机（Windows）解析不到 Upstash 域名，会报 &lt;unresolved&gt;。
     */
    private final ClientResources clientResources = ClientResources.builder()
            .dnsResolver(DnsResolvers.JVM_DEFAULT)
            .build();

    /** 当前配置快照对应的哈希环与通道池；配置变更时整体替换（改配置即时生效） */
    private volatile Ring ring;

    /** 一份实例配置 + 按它建好的哈希环。signature 用于判断配置是否变了 */
    private record Ring(String signature, List<IntegrationSettingsService.RedisInstance> instances,
                        SortedMap<Long, String> circle, Map<String, RedisTransport> transports) {
    }

    /** 当前是否有可用实例（无配置 = 整体禁用，调用方应直接走原路径） */
    public boolean enabled() {
        return settings.redis().enabled();
    }

    /** 当前配置的实例列表（管理页展示、逐实例探活用） */
    public List<IntegrationSettingsService.RedisInstance> instances() {
        return settings.redis().instances();
    }

    public String keyPrefix() {
        return settings.redis().keyPrefix();
    }

    /**
     * 在 key 所属的实例上执行命令。Redis 未启用或该实例故障时返回 null，
     * 调用方一律按「未命中」处理。
     */
    public <T> T onKey(String key, Function<RedisTransport, T> action) {
        var current = ring();
        if (current == null) {
            return null;
        }
        var name = locate(current, key);
        return name == null ? null : execute(current, name, action);
    }

    /** 在指定实例上执行命令（逐实例探活用）；失败返回 null */
    public <T> T onInstance(String instanceName, Function<RedisTransport, T> action) {
        var current = ring();
        return current == null ? null : execute(current, instanceName, action);
    }

    private <T> T execute(Ring current, String name, Function<RedisTransport, T> action) {
        try {
            var transport = transport(current, name);
            return transport == null ? null : action.apply(transport);
        } catch (Exception exception) {
            // 缓存层故障不应影响业务：记一条 WARN 后按未命中处理
            log.warn("Redis 实例 {} 操作失败（按未命中处理）：{}", name, exception.getMessage());
            return null;
        }
    }

    /** 定位 key 所属实例：哈希值在环上顺时针找第一个虚拟节点 */
    private String locate(Ring current, String key) {
        if (current.circle().isEmpty()) {
            return null;
        }
        var tail = current.circle().tailMap(hash(key));
        return tail.isEmpty() ? current.circle().get(current.circle().firstKey()) : tail.get(tail.firstKey());
    }

    /** md5 前 4 字节（大端）作为环上位置；与 Python 侧实现一致 */
    static long hash(String value) {
        byte[] digest = md5(value);
        return ((long) (digest[0] & 0xFF) << 24)
                | ((long) (digest[1] & 0xFF) << 16)
                | ((long) (digest[2] & 0xFF) << 8)
                | (digest[3] & 0xFF);
    }

    private static byte[] md5(String value) {
        try {
            return MessageDigest.getInstance("MD5").digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("MD5 unavailable", exception);
        }
    }

    /** 取当前哈希环；配置变化时重建（旧通道关闭） */
    private Ring ring() {
        var config = settings.redis();
        if (!config.enabled()) {
            closeRing();
            return null;
        }
        var signature = signature(config.instances());
        var current = ring;
        if (current != null && current.signature().equals(signature)) {
            return current;
        }
        synchronized (this) {
            if (ring != null && ring.signature().equals(signature)) {
                return ring;
            }
            closeRing();
            var circle = new TreeMap<Long, String>();
            for (var instance : config.instances()) {
                for (int index = 0; index < VNODES; index++) {
                    circle.put(hash(instance.name() + "#" + index), instance.name());
                }
            }
            ring = new Ring(signature, config.instances(), circle, new ConcurrentHashMap<>());
            log.info("Redis 分片环已重建：{} 个实例 {}", config.instances().size(),
                    config.instances().stream().map(IntegrationSettingsService.RedisInstance::name).toList());
            return ring;
        }
    }

    /** 懒建通道：某实例第一次被用到时才连接，避免配置里的坏实例拖慢启动 */
    private RedisTransport transport(Ring current, String name) {
        var existing = current.transports().get(name);
        if (existing != null) {
            return existing;
        }
        var instance = current.instances().stream()
                .filter(item -> item.name().equals(name)).findFirst().orElse(null);
        if (instance == null) {
            return null;
        }
        synchronized (current.transports()) {
            var again = current.transports().get(name);
            if (again != null) {
                return again;
            }
            var created = create(instance);
            current.transports().put(name, created);
            return created;
        }
    }

    /** 按 URL 与 transport 字段建通道 */
    private RedisTransport create(IntegrationSettingsService.RedisInstance instance) {
        var timeoutSeconds = settings.redis().timeoutSeconds();
        var timeout = Duration.ofMillis((long) (timeoutSeconds * 1000));
        if (useRest(instance)) {
            var uri = URI.create(instance.url());
            var host = uri.getHost();
            // 配了 curl_cffi 中继就优先走它：直连 Upstash 的 TLS 握手在部分网络会被间歇性掐断
            var relayUrl = settings.system().curlHelperUrl();
            log.info("Redis 实例 {} 使用 HTTPS REST 通道（{}{}）", instance.name(), host,
                    relayUrl.isBlank() ? "，直连" : "，经中继 " + relayUrl);
            return new RestRedisTransport(restHttpClient, "https://" + host, passwordOf(uri),
                    objectMapper, timeout, relayUrl);
        }
        var redisUri = RedisURI.create(instance.url());
        redisUri.setTimeout(timeout);
        var client = RedisClient.create(clientResources, redisUri);
        client.setDefaultTimeout(timeout);
        log.info("Redis 实例 {} 使用原生 RESP 通道（{}:{}）", instance.name(), redisUri.getHost(), redisUri.getPort());
        return new RespRedisTransport(client, client.connect());
    }

    /**
     * 是否走 REST：显式 rest / https 链接一律走；auto 时 Upstash 主机走 REST
     * （其 6379 常被网络封禁，而 443 一律放行）。
     */
    private static boolean useRest(IntegrationSettingsService.RedisInstance instance) {
        var mode = instance.transport() == null ? "auto" : instance.transport().strip().toLowerCase();
        if (mode.equals("rest")) {
            return true;
        }
        if (mode.equals("resp")) {
            return false;
        }
        var url = instance.url() == null ? "" : instance.url().toLowerCase();
        return url.startsWith("https://") || url.contains(".upstash.io");
    }

    /** 从连接串里取密码：Upstash 的 REST token 与 Redis 密码是同一个 */
    private static String passwordOf(URI uri) {
        var userInfo = uri.getUserInfo();
        if (userInfo == null || userInfo.isBlank()) {
            return "";
        }
        var separator = userInfo.indexOf(':');
        return separator < 0 ? userInfo : userInfo.substring(separator + 1);
    }

    /** 实例名 + URL + 通道模式的组合指纹：任一变化都要重建环，保证改配置即时生效 */
    private static String signature(List<IntegrationSettingsService.RedisInstance> instances) {
        var parts = new ArrayList<String>();
        for (var instance : instances) {
            parts.add(instance.name() + "=" + instance.url() + "@" + instance.transport());
        }
        return String.join("|", parts);
    }

    private synchronized void closeRing() {
        var current = ring;
        if (current == null) {
            return;
        }
        ring = null;
        for (var transport : current.transports().values()) {
            try {
                transport.close();
            } catch (Exception exception) {
                log.debug("Redis 通道关闭失败（忽略）：{}", exception.getMessage());
            }
        }
    }

    @PreDestroy
    void shutdown() {
        closeRing();
        clientResources.shutdown(0, 2, TimeUnit.SECONDS);
    }
}
