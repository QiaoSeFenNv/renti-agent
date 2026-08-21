package com.renti.agent.modules.platform.api;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ThreadLocalRandom;

import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 天地图瓦片 Key 分发：前端启动时调用此接口随机获取一个瓦片 Key，
 * 池中多个 Key 分摊 QPS 压力，避免单 Key 被 429 限流。
 *
 * <p>本接口无需登录认证，返回的 Key 仅用于前端瓦片渲染（WMTS）。
 * 服务端地理编码/路线规划等 API Key 走 {@link MapProviderAdminController}。</p>
 */
@Slf4j
@RestController
@RequestMapping("/api/map")
@RequiredArgsConstructor
public class MapTileKeyController {

    private final IntegrationSettingsService integrationSettings;

    /**
     * 随机返回一个可用的天地图瓦片 Key。
     * 池为空时返回空字符串，前端可回落 VITE_TIANDITU_WEB_KEY 环境变量。
     */
    @GetMapping("/tile-keys")
    public Map<String, Object> tileKey() {
        var keys = integrationSettings.tiandituTileKeys();
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        if (keys.isEmpty()) {
            body.put("key", "");
            body.put("poolSize", 0);
            body.put("summary", "瓦片 Key 池为空，前端将使用环境变量兜底。");
        } else {
            var chosen = keys.get(ThreadLocalRandom.current().nextInt(keys.size()));
            body.put("key", chosen);
            body.put("poolSize", keys.size());
            body.put("summary", "已从 " + keys.size() + " 个 Key 中随机分配。");
        }
        return body;
    }
}