package com.renti.agent.modules.ingestion.application;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import java.util.List;

import org.junit.jupiter.api.Test;

class NodeCrawlerRunnerTest {

    @Test
    void shouldUseConservativeDefaultCrawlerDelays() {
        assertThat(pacingArguments(Map.of()))
                .containsExactly(
                        "--request-delay-ms", "8000",
                        "--detail-delay-ms", "3500");
    }

    @Test
    void shouldClampCrawlerDelaysThatAreConfiguredTooFast() {
        assertThat(pacingArguments(Map.of(
                "requestDelayMs", 10,
                "detailDelayMs", 10)))
                .containsExactly(
                        "--request-delay-ms", "300",
                        "--detail-delay-ms", "300");
    }

    @Test
    void shouldAllowOpenApiSourcesToRunFasterThanHeadlessCrawlers() {
        // 贝壳/魔方直调开放接口，节奏比无头渲染快一个数量级；真正的下限由各脚本自己把关
        assertThat(pacingArguments(Map.of("requestDelayMs", 800)))
                .contains("--request-delay-ms", "800");
    }

    @Test
    void shouldKeepBeikeAndLianjiaOnTheSameOpenApiScript() {
        var beike = new BeikeShanghaiPlugin(null, null, null);
        var lianjia = new LianjiaShanghaiPlugin(null, null, null);

        assertThat(beike.defaultOptions().get("brand")).isEqualTo("beike");
        assertThat(lianjia.defaultOptions().get("brand")).isEqualTo("lianjia");
    }

    @Test
    void shouldSurfaceAccessRestrictionsReportedByTheCrawler() {
        assertThat(restrictionMessage(Map.of("errors", List.of(
                "https://example.test/page-2: access_restricted_login"))))
                .contains("login");
        assertThat(restrictionMessage(Map.of("errors", List.of("https://example.test/page-2: empty"))))
                .isEmpty();
    }

    @SuppressWarnings("unchecked")
    private static List<String> pacingArguments(Map<String, Object> options) {
        try {
            var method = NodeCrawlerRunner.class.getDeclaredMethod("pacingArguments", Map.class);
            method.setAccessible(true);
            return (List<String>) method.invoke(null, options);
        } catch (ReflectiveOperationException exception) {
            throw new AssertionError("NodeCrawlerRunner 尚未实现低频采集参数", exception);
        }
    }

    private static String restrictionMessage(Map<String, Object> payload) {
        try {
            var method = NodeCrawlerRunner.class.getDeclaredMethod("restrictionMessage", Map.class);
            method.setAccessible(true);
            return (String) method.invoke(null, payload);
        } catch (ReflectiveOperationException exception) {
            throw new AssertionError("NodeCrawlerRunner 尚未传播访问限制", exception);
        }
    }
}
