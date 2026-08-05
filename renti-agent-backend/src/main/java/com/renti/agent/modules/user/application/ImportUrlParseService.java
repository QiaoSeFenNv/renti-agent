package com.renti.agent.modules.user.application;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.renti.agent.infrastructure.client.DeepSeekClient;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * 导入房源 URL 智能解析：抓取网页文本 → LLM 抽取结构化房源草稿 → 前端预填表单由用户核对补充。
 *
 * <p>额度规则与其他 AI 功能一致：用户自备 LLM 直连其端点不计额度；
 * 否则消耗平台 LLM 额度（{@link LlmQuotaService#tryConsume}），额度不足直接拒绝。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ImportUrlParseService {

    private static final int MAX_HTML_BYTES = 400_000;
    private static final int MAX_TEXT_CHARS = 6_000;
    private static final Pattern SCRIPT_STYLE = Pattern.compile("(?is)<(script|style|noscript)[^>]*>.*?</\\1>");
    private static final Pattern TAGS = Pattern.compile("<[^>]+>");
    private static final Pattern SPACES = Pattern.compile("[\\s\\u00a0]+");

    private final DeepSeekClient deepSeekClient;
    private final UserSettingsService userSettingsService;
    private final LlmQuotaService llmQuotaService;
    private final ObjectMapper objectMapper;

    public Map<String, Object> parse(Long userId, Map<String, Object> payload) {
        var url = String.valueOf(payload == null ? "" : payload.getOrDefault("url", "")).strip();
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            return error("invalid_url", "请输入以 http(s):// 开头的房源页面链接。");
        }

        var settings = userSettingsService.getSettings(userId);
        var personalKey = str(settings.get("personalLlmApiKey"));
        var usePersonal = !personalKey.isBlank();
        if (!usePersonal) {
            if (!deepSeekClient.isConfigured()) {
                return error("llm_not_configured", "平台 LLM 未配置，且你未填写个人 LLM Key，无法解析。");
            }
            if (!llmQuotaService.tryConsume(userId)) {
                return error("llm_quota_exhausted", "平台 AI 额度已用完：可在账号设置填入个人 LLM Key（不计额度），或联系管理员调整额度。");
            }
        }

        String pageText;
        try {
            pageText = fetchPageText(url);
        } catch (Exception exception) {
            return error("fetch_failed", "网页抓取失败（目标站可能需要登录或有反爬限制）：" + exception.getMessage()
                    + "。你也可以把页面文字复制进标题等字段手动导入。");
        }
        if (pageText.isBlank()) {
            return error("empty_page", "网页没有可解析的文本内容（可能是纯 JS 渲染页面），请手动填写表单。");
        }

        String answer;
        try {
            var messages = List.of(
                    DeepSeekClient.ChatMessage.system("""
                            你是租房房源信息抽取器。从给定网页文本中抽取一套房源的信息，只输出一个 JSON 对象，字段：
                            title（标题）, rentPrice（月租金数字，无法确认则 0）, layout（户型如 2室1厅）,
                            rentType（整租或合租，默认整租）, areaSqm（面积数字，无法确认则 0）,
                            city（城市中文名）, district（行政区）, community（小区/公寓名）,
                            orientation（朝向）, tags（字符串数组，最多 6 个）, image（首图 URL，没有则空串）,
                            confidence（0-1，你对抽取准确性的把握）。
                            不得编造页面中不存在的信息；对应字段缺失时用空串或 0。"""),
                    DeepSeekClient.ChatMessage.user("网页 URL：" + url + "\n网页文本：\n" + pageText));
            if (usePersonal) {
                answer = deepSeekClient.chatWith(
                        str(settings.get("personalLlmProvider")).equalsIgnoreCase("anthropic") ? "anthropic" : "openai",
                        str(settings.get("personalLlmBaseUrl")).isBlank()
                                ? "https://api.deepseek.com" : str(settings.get("personalLlmBaseUrl")),
                        personalKey,
                        str(settings.get("personalLlmModel")).isBlank()
                                ? "deepseek-chat" : str(settings.get("personalLlmModel")),
                        60, messages, 0.1);
            } else {
                // 平台路径：尊重用户按用途选择的聊天模型（URL 解析归入 chat 用途）
                answer = deepSeekClient.chatWithModel(str(settings.get("chatModel")), messages, 0.1);
            }
        } catch (Exception exception) {
            return error("llm_failed", "AI 解析失败：" + exception.getMessage());
        }

        var draft = extractJson(answer);
        if (draft.isEmpty()) {
            return error("parse_failed", "AI 未能从该页面抽取出房源信息，请手动填写表单。");
        }
        draft.put("sourceUrl", url);
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("draft", draft);
        body.put("usedPersonalLlm", usePersonal);
        body.put("summary", "已解析出房源草稿，请核对并补充缺失字段后提交导入。");
        log.info("import url parse ok userId={} personal={} url={}", userId, usePersonal, url);
        return body;
    }

    /** 抓取网页并压成纯文本（去 script/style/标签，保留 og meta 提示） */
    private String fetchPageText(String url) throws Exception {
        var client = HttpClient.newBuilder()
                .followRedirects(HttpClient.Redirect.NORMAL)
                .connectTimeout(Duration.ofSeconds(8))
                .build();
        var request = HttpRequest.newBuilder(URI.create(url))
                .timeout(Duration.ofSeconds(12))
                .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36")
                .header("Accept-Language", "zh-CN,zh;q=0.9")
                .GET()
                .build();
        var response = client.send(request, HttpResponse.BodyHandlers.ofByteArray());
        if (response.statusCode() >= 400) {
            throw new IllegalStateException("HTTP " + response.statusCode());
        }
        var bytes = response.body();
        if (bytes.length > MAX_HTML_BYTES) {
            bytes = java.util.Arrays.copyOf(bytes, MAX_HTML_BYTES);
        }
        var html = new String(bytes, java.nio.charset.StandardCharsets.UTF_8);

        var metaHints = new StringBuilder();
        var metaMatcher = Pattern.compile("(?i)<meta[^>]+(?:property|name)=[\"'](og:title|og:image|og:description|description)[\"'][^>]+content=[\"']([^\"']{1,400})[\"']").matcher(html);
        while (metaMatcher.find()) {
            metaHints.append(metaMatcher.group(1)).append(": ").append(metaMatcher.group(2)).append('\n');
        }

        var text = SCRIPT_STYLE.matcher(html).replaceAll(" ");
        text = TAGS.matcher(text).replaceAll(" ");
        text = SPACES.matcher(text).replaceAll(" ").strip();
        var combined = metaHints + text;
        return combined.length() > MAX_TEXT_CHARS ? combined.substring(0, MAX_TEXT_CHARS) : combined;
    }

    private Map<String, Object> extractJson(String content) {
        var text = (content == null ? "" : content).strip();
        int start = text.indexOf('{');
        int end = text.lastIndexOf('}');
        if (start < 0 || end <= start) {
            return new LinkedHashMap<>();
        }
        try {
            var value = objectMapper.readValue(text.substring(start, end + 1), Map.class);
            var result = new LinkedHashMap<String, Object>();
            for (var entry : ((Map<?, ?>) value).entrySet()) {
                result.put(String.valueOf(entry.getKey()), entry.getValue());
            }
            return result;
        } catch (Exception exception) {
            return new LinkedHashMap<>();
        }
    }

    private static String str(Object value) {
        return value == null ? "" : String.valueOf(value).strip();
    }

    private static Map<String, Object> error(String code, String summary) {
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", false);
        body.put("code", code);
        body.put("summary", summary);
        return body;
    }
}
