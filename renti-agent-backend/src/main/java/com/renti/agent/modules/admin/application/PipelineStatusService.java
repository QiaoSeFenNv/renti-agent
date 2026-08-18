package com.renti.agent.modules.admin.application;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.Map;

import com.renti.agent.infrastructure.persistence.entity.PlatformConfigEntity;
import com.renti.agent.infrastructure.persistence.repository.PlatformConfigRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

/**
 * 检索链路手动测试结果持久化。
 *
 * <p>管理员在「接口提供商」页点击「测试连通」后，前端将测试结果推到这里，
 * 检索链路页读取持久化的状态，不做自动探活（避免浪费 API 额度）。
 *
 * <p>数据存储在 platform_config 表，config_key = 'pipeline_test_status'，
 * config_json 为 {@code {"intent": "ok", "locate": "ok", "rank": "idle", "summary": "ok"}}。
 */
@Service
@RequiredArgsConstructor
public class PipelineStatusService {

    private static final String CONFIG_KEY = "pipeline_test_status";

    private final PlatformConfigRepository repository;

    /** 读取全部已持久化的阶段状态；空则返回空 Map（调用方兜底为 idle）。 */
    public Map<String, Object> getStatus() {
        return repository.findById(CONFIG_KEY)
                .map(PlatformConfigEntity::getConfigJson)
                .orElseGet(LinkedHashMap::new);
    }

    /** 合并更新指定阶段的状态（只覆盖传入的键，其余保持不变）。 */
    public void updateStatus(Map<String, Object> updates) {
        var existing = repository.findById(CONFIG_KEY)
                .map(PlatformConfigEntity::getConfigJson)
                .orElseGet(LinkedHashMap::new);
        existing.putAll(updates);

        var entity = repository.findById(CONFIG_KEY).orElseGet(() -> {
            var e = new PlatformConfigEntity();
            e.setConfigKey(CONFIG_KEY);
            return e;
        });
        entity.setConfigJson(new LinkedHashMap<>(existing));
        entity.setUpdatedAt(OffsetDateTime.now());
        repository.save(entity);
    }
}