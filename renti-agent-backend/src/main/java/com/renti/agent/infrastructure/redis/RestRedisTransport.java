package com.renti.agent.infrastructure.redis;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Upstash HTTPS REST 通道：命令以 JSON 数组 POST 到 {@code https://<host>}，
 * 响应形如 {@code {"result": ...}} 或 {@code {"error": "..."}}。
 *
 * <p>存在的理由：不少网络环境（本项目开发机即是）封禁 6379 出站，而 443 一律放行。
 * 用途都是小 JSON、低频读写，REST 少一点吞吐无关紧要，换来的是「哪都能连上」。</p>
 *
 * <p>用 JDK HttpClient 而非项目通用的 RestClient(HttpURLConnection)：后者对该端点会被
 * 直接 Connection reset，JDK HttpClient 走 HTTP/2 可正常握手。</p>
 */
public class RestRedisTransport implements RedisTransport {

    private final HttpClient httpClient;
    private final URI endpoint;
    private final String token;
    private final ObjectMapper objectMapper;
    private final Duration timeout;
    /** curl_cffi 中继地址；非空时命令改由中继转发（Chrome TLS 指纹，规避握手被掐断） */
    private final String relayUrl;

    public RestRedisTransport(HttpClient httpClient, String baseUrl, String token,
                              ObjectMapper objectMapper, Duration timeout, String relayUrl) {
        this.httpClient = httpClient;
        this.endpoint = URI.create(baseUrl);
        this.token = token;
        this.objectMapper = objectMapper;
        this.timeout = timeout;
        this.relayUrl = relayUrl == null ? "" : relayUrl.strip();
    }

    @Override
    public String get(String key) {
        var result = execute("GET", key);
        return result == null ? null : String.valueOf(result);
    }

    @Override
    public void setex(String key, long ttlSeconds, String value) {
        execute("SET", key, value, "EX", String.valueOf(ttlSeconds));
    }

    @Override
    public boolean setNxEx(String key, String value, long ttlSeconds) {
        // 未抢到时 Upstash 返回 result:null（与命令失败不同，后者走 error 分支抛异常）
        return execute("SET", key, value, "NX", "EX", String.valueOf(ttlSeconds)) != null;
    }

    @Override
    public long incr(String key) {
        return number(execute("INCR", key));
    }

    @Override
    public void expire(String key, long ttlSeconds) {
        execute("EXPIRE", key, String.valueOf(ttlSeconds));
    }

    @Override
    public void del(String key) {
        execute("DEL", key);
    }

    @Override
    public String ping() {
        var result = execute("PING");
        return result == null ? "" : String.valueOf(result);
    }

    @Override
    public long dbsize() {
        return number(execute("DBSIZE"));
    }

    @Override
    public void flushdb() {
        execute("FLUSHDB");
    }

    @Override
    public String infoMemory() {
        var result = execute("INFO", "memory");
        return result == null ? "" : String.valueOf(result);
    }

    @Override
    public void close() {
        // HttpClient 由路由层共享，不在此关闭
    }

    /** 发一条命令；上游报错或响应异常一律抛出，由路由层按未命中处理 */
    @SuppressWarnings("unchecked")
    private Object execute(String... args) {
        List<String> command = new ArrayList<>(args.length);
        for (var arg : args) {
            command.add(arg);
        }
        try {
            var request = relayUrl.isEmpty() ? directRequest(command) : relayRequest(command);
            var response = httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw new IllegalStateException("Upstash REST HTTP " + response.statusCode()
                        + "：" + snippet(response.body()));
            }
            Map<String, Object> parsed = objectMapper.readValue(response.body(), Map.class);
            if (parsed.get("error") != null) {
                throw new IllegalStateException("Upstash REST 错误：" + parsed.get("error"));
            }
            return parsed.get("result");
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Upstash REST 请求被中断", exception);
        } catch (RuntimeException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new IllegalStateException("Upstash REST 请求失败：" + exception.getMessage(), exception);
        }
    }

    /** 直连 Upstash */
    private HttpRequest directRequest(List<String> command) throws Exception {
        return HttpRequest.newBuilder(endpoint)
                .timeout(timeout)
                .header("Authorization", "Bearer " + token)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(objectMapper.writeValueAsBytes(command)))
                .build();
    }

    /**
     * 经本机 Python 中继（curl_cffi / Chrome 指纹）转发。
     * 本机网络对 JVM 发起的 TLS 会间歇性掐断握手，直连表现为时好时坏；中继不受影响。
     */
    private HttpRequest relayRequest(List<String> command) throws Exception {
        var body = new java.util.LinkedHashMap<String, Object>();
        body.put("url", endpoint.toString());
        body.put("apiKey", token);
        body.put("command", command);
        body.put("timeout", timeout.toMillis() / 1000.0);
        var relayEndpoint = URI.create(relayUrl.replaceAll("/+$", "") + "/internal/redis");
        return HttpRequest.newBuilder(relayEndpoint)
                .timeout(timeout.plusSeconds(5))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(objectMapper.writeValueAsBytes(body)))
                .build();
    }

    private static String snippet(String text) {
        var clean = text == null ? "" : text.strip();
        return clean.length() > 200 ? clean.substring(0, 200) : clean;
    }

    private static long number(Object value) {
        return value instanceof Number num ? num.longValue() : 0L;
    }
}
