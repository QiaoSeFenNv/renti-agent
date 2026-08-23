package com.renti.agent.modules.rag.application;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import com.renti.agent.modules.platform.application.SystemIntegrationsConfigService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import static com.renti.agent.modules.platform.application.SystemIntegrationsConfigService.boundedInt;
import static com.renti.agent.modules.platform.application.SystemIntegrationsConfigService.choice;
import static com.renti.agent.modules.platform.application.SystemIntegrationsConfigService.text;

/**
 * RAG 配置读取/保存与生效状态判定。响应结构对齐旧 rag/config.py 的
 * rag_config_payload / _update_rag_config_in_database。
 *
 * <p>嵌入只认 embeddingProviders 池，不再支持 legacy 平铺字段。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class RagConfigService {

    private final SystemIntegrationsConfigService systemIntegrationsConfigService;
    private final IntegrationSettingsService integrationSettingsService;

    /** GET /api/admin/rag/config */
    @Transactional(readOnly = true)
    public Map<String, Object> getPayload() {
        var body = configPayload();
        body.put("summary", "RAG 配置已读取。");
        return body;
    }

    /** PUT /api/admin/rag/config：校验 + 保存到配置中心 rag 段 */
    @Transactional
    public Map<String, Object> updatePayload(Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var current = systemIntegrationsConfigService.normalizedRagSection();
        var rag = new LinkedHashMap<String, Object>(current);
        // 只覆盖本次提交的字段，未提交的保留现值（避免各页面部分保存互相覆盖）
        if (source.containsKey("qdrantUrl")) rag.put("qdrantUrl", text(source.get("qdrantUrl"), ""));
        if (source.containsKey("qdrantCollection")) rag.put("qdrantCollection", text(source.get("qdrantCollection"), SystemIntegrationsConfigService.DEFAULT_QDRANT_COLLECTION));
        if (source.containsKey("proxyUrl")) rag.put("proxyUrl", text(source.get("proxyUrl"), ""));
        if (source.containsKey("deepseekBaseUrl")) rag.put("deepseekBaseUrl", text(source.get("deepseekBaseUrl"), SystemIntegrationsConfigService.DEFAULT_DEEPSEEK_BASE_URL));
        if (source.containsKey("mqeEnabled")) rag.put("mqeEnabled", Boolean.TRUE.equals(source.get("mqeEnabled")));
        if (source.containsKey("mqeQueryCount")) rag.put("mqeQueryCount", boundedInt(source.get("mqeQueryCount"), 3, 1, 8));
        if (source.containsKey("hydeEnabled")) rag.put("hydeEnabled", Boolean.TRUE.equals(source.get("hydeEnabled")));
        if (source.containsKey("candidatePoolMultiplier")) rag.put("candidatePoolMultiplier", boundedInt(source.get("candidatePoolMultiplier"), 4, 1, 10));
        if (source.containsKey("queryExpansionProvider")) rag.put("queryExpansionProvider", choice(source.get("queryExpansionProvider"), Set.of("llm"), "llm"));
        if (source.containsKey("llmRerankEnabled")) rag.put("llmRerankEnabled", Boolean.TRUE.equals(source.get("llmRerankEnabled")));
        if (source.containsKey("llmRerankTopN")) rag.put("llmRerankTopN", boundedInt(source.get("llmRerankTopN"), 12, 3, 30));
        if (source.containsKey("embeddingProviders")) rag.put("embeddingProviders", source.get("embeddingProviders"));
        if (source.containsKey("rerankProviders")) rag.put("rerankProviders", source.get("rerankProviders"));
        // 库内向量模型标识：与渠道 model 不一致的渠道在检索嵌入时被跳过，防止跨模型空间错位静默劣化
        if (source.containsKey("embeddingModelTag")) rag.put("embeddingModelTag", text(source.get("embeddingModelTag"), ""));

        // 敏感 key：显式 clearXxx=true 清空，提交非空值覆盖，否则保留现值
        for (var pair : new String[][]{
                {"qdrantApiKey", "clearQdrantApiKey"},
                {"deepseekApiKey", "clearDeepseekApiKey"}}) {
            var secret = text(source.get(pair[0]), "");
            if (Boolean.TRUE.equals(source.get(pair[1]))) {
                rag.put(pair[0], "");
            } else if (!secret.isEmpty()) {
                rag.put(pair[0], secret);
            }
        }
        systemIntegrationsConfigService.mergeAndSave(Map.of("rag", rag));
        log.info("RAG config updated");

        var body = configPayload();
        body.put("summary", "RAG 配置已保存到数据库。API key 不会在接口中回显。");
        return body;
    }

    /** 数据库配置叠加环境变量兜底后的 rag 生效视图 */
    @Transactional(readOnly = true)
    public Map<String, Object> effectiveRag() {
        var section = new LinkedHashMap<>(systemIntegrationsConfigService.normalizedRagSection());
        var typed = integrationSettingsService.rag();
        fallback(section, "qdrantUrl", typed.qdrantUrl());
        fallback(section, "qdrantApiKey", typed.qdrantApiKey());
        fallback(section, "qdrantCollection", typed.qdrantCollection());
        fallback(section, "proxyUrl", typed.proxyUrl());
        return section;
    }

    public boolean qdrantConfigured(Map<String, Object> rag) {
        return !text(rag.get("qdrantUrl"), "").isEmpty() && !text(rag.get("qdrantApiKey"), "").isEmpty();
    }

    /** 池中至少有一个完整配置的嵌入渠道 */
    public boolean embeddingConfigured(Map<String, Object> rag) {
        var providers = rag.get("embeddingProviders");
        if (!(providers instanceof List<?> list)) return false;
        for (var raw : list) {
            if (!(raw instanceof Map<?, ?> pm)) continue;
            if (!text(pm.get("url"), "").isEmpty()
                    && !text(pm.get("apiKey"), "").isEmpty()
                    && !text(pm.get("model"), "").isEmpty()) {
                return true;
            }
        }
        return false;
    }

    public boolean embeddingAvailable(Map<String, Object> rag) {
        return embeddingConfigured(rag);
    }

    /** 对齐旧 _indexing_configured（新栈 embedding 从池配置判断） */
    public boolean indexingConfigured(Map<String, Object> rag) {
        return qdrantConfigured(rag) && embeddingAvailable(rag);
    }

    /** 第一个有效池条目的模型名，否则 not_configured */
    public String effectiveEmbeddingProvider(Map<String, Object> rag) {
        var providers = rag.get("embeddingProviders");
        if (!(providers instanceof List<?> list)) return "not_configured";
        for (var raw : list) {
            if (!(raw instanceof Map<?, ?> pm)) continue;
            var model = text(pm.get("model"), "");
            if (!model.isEmpty() && !text(pm.get("url"), "").isEmpty()) {
                return model;
            }
        }
        return "not_configured";
    }

    /** 对齐旧 rag_config_payload（不含 summary） */
    private LinkedHashMap<String, Object> configPayload() {
        var rag = effectiveRag();
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("effectiveEmbeddingProvider", effectiveEmbeddingProvider(rag));
        body.put("deepseekBaseUrl", text(rag.get("deepseekBaseUrl"),
                SystemIntegrationsConfigService.DEFAULT_DEEPSEEK_BASE_URL));
        body.put("deepseekApiKeyConfigured", !text(rag.get("deepseekApiKey"), "").isEmpty());
        body.put("deepseekApiKey", text(rag.get("deepseekApiKey"), ""));
        body.put("mqeEnabled", Boolean.TRUE.equals(rag.get("mqeEnabled")));
        body.put("mqeQueryCount", boundedInt(rag.get("mqeQueryCount"), 3, 1, 8));
        body.put("hydeEnabled", Boolean.TRUE.equals(rag.get("hydeEnabled")));
        body.put("candidatePoolMultiplier", boundedInt(rag.get("candidatePoolMultiplier"), 4, 1, 10));
        body.put("queryExpansionProvider", text(rag.get("queryExpansionProvider"), "llm"));
        body.put("llmRerankEnabled", Boolean.TRUE.equals(rag.get("llmRerankEnabled")));
        body.put("llmRerankTopN", boundedInt(rag.get("llmRerankTopN"), 12, 3, 30));
        body.put("embeddingProviders", rag.get("embeddingProviders") == null ? List.of() : rag.get("embeddingProviders"));
        body.put("embeddingModelTag", text(rag.get("embeddingModelTag"), ""));
        body.put("rerankProviders", rag.get("rerankProviders") == null ? List.of() : rag.get("rerankProviders"));
        body.put("embeddingConfigured", embeddingConfigured(rag));
        body.put("embeddingAvailable", embeddingAvailable(rag));
        body.put("qdrantUrl", text(rag.get("qdrantUrl"), ""));
        body.put("qdrantCollection", text(rag.get("qdrantCollection"),
                SystemIntegrationsConfigService.DEFAULT_QDRANT_COLLECTION));
        body.put("qdrantApiKeyConfigured", !text(rag.get("qdrantApiKey"), "").isEmpty());
        body.put("qdrantApiKey", text(rag.get("qdrantApiKey"), ""));
        body.put("proxyUrl", text(rag.get("proxyUrl"), ""));
        body.put("qdrantConfigured", qdrantConfigured(rag));
        return body;
    }

    private void fallback(Map<String, Object> section, String key, String value) {
        if (text(section.get(key), "").isEmpty() && value != null && !value.isBlank()) {
            section.put(key, value);
        }
    }
}