package com.renti.agent.modules.user.api;

import java.util.LinkedHashMap;
import java.util.Map;

import com.renti.agent.common.annotation.CurrentUser;
import com.renti.agent.modules.auth.application.UserPrincipal;
import com.renti.agent.modules.notification.application.NotificationService;
import com.renti.agent.modules.user.application.SearchHistoryService;
import com.renti.agent.modules.user.application.UserSavedPlaceService;
import com.renti.agent.modules.user.application.UserSettingsService;
import com.renti.agent.modules.user.application.UserWorkspaceService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * 用户工作台接口：设置/收藏/搜索历史/导入房源/公告。路径受用户会话保护。
 */
@Slf4j
@RestController
@RequestMapping("/api/user")
@RequiredArgsConstructor
public class UserController {

    private final UserSettingsService userSettingsService;
    private final UserWorkspaceService userWorkspaceService;
    private final SearchHistoryService searchHistoryService;
    private final NotificationService notificationService;
    private final UserSavedPlaceService userSavedPlaceService;
    private final com.renti.agent.modules.user.application.UserImportedListingSearchService userImportedListingSearchService;

    // ---------------------------------------------------------------- settings

    @PostMapping("/personal-llm/test")
    public Map<String, Object> testPersonalLlm(@CurrentUser UserPrincipal user) {
        return userSettingsService.testPersonalLlm(user.id());
    }

    @GetMapping("/settings")
    public Map<String, Object> getSettings(@CurrentUser UserPrincipal user) {
        return userSettingsService.settingsPayload(user.id());
    }

    @PutMapping("/settings")
    public Map<String, Object> updateSettings(@CurrentUser UserPrincipal user,
                                              @RequestBody(required = false) Map<String, Object> payload) {
        var result = userSettingsService.updateSettings(user.id(), payload);
        log.info("user settings update userId={}", user.id());
        return result;
    }

    // --------------------------------------------------------------- favorites

    @GetMapping("/favorites")
    public Map<String, Object> listFavorites(@CurrentUser UserPrincipal user) {
        return userWorkspaceService.listFavoritesPayload(user.id());
    }

    @PostMapping("/favorites")
    public Map<String, Object> saveFavorite(@CurrentUser UserPrincipal user,
                                            @RequestBody(required = false) Map<String, Object> payload) {
        var result = userWorkspaceService.saveFavoritePayload(user.id(), payload);
        log.info("user favorite save userId={} ok={}", user.id(), result.get("ok"));
        return result;
    }

    @DeleteMapping("/favorites/{listingId}")
    public Map<String, Object> deleteFavorite(@CurrentUser UserPrincipal user,
                                              @PathVariable String listingId) {
        var result = userWorkspaceService.deleteFavoritePayload(user.id(), listingId);
        log.info("user favorite delete userId={} listingId={} removed={}", user.id(), listingId,
                result.get("removed"));
        return result;
    }

    // ------------------------------------------------------------ saved places

    @GetMapping("/saved-places")
    public Map<String, Object> listSavedPlaces(@CurrentUser UserPrincipal user) {
        return userSavedPlaceService.listPayload(user.id());
    }

    @PostMapping("/saved-places")
    public Map<String, Object> saveSavedPlace(@CurrentUser UserPrincipal user,
                                              @RequestBody(required = false) Map<String, Object> payload) {
        var result = userSavedPlaceService.savePayload(user.id(), payload);
        log.info("user saved-place save userId={} ok={}", user.id(), result.get("ok"));
        return result;
    }

    @DeleteMapping("/saved-places/{id}")
    public Map<String, Object> deleteSavedPlace(@CurrentUser UserPrincipal user, @PathVariable Long id) {
        var result = userSavedPlaceService.deletePayload(user.id(), id);
        log.info("user saved-place delete userId={} id={} removed={}", user.id(), id, result.get("removed"));
        return result;
    }

    // ----------------------------------------------------------------- history

    @GetMapping("/history")
    public Map<String, Object> listHistory(@CurrentUser UserPrincipal user) {
        return searchHistoryService.listPayload(user.id());
    }

    @DeleteMapping("/history")
    public Map<String, Object> clearHistory(@CurrentUser UserPrincipal user) {
        var result = searchHistoryService.clearPayload(user.id());
        log.info("user history clear userId={} removed={}", user.id(), result.get("removed"));
        return result;
    }

    // -------------------------------------------------------- imported listings

    @GetMapping("/imported-listings")
    public Map<String, Object> listImported(@CurrentUser UserPrincipal user,
                                            @RequestParam(defaultValue = "上海") String city,
                                            @RequestParam(required = false) Integer page,
                                            @RequestParam(required = false) Integer size,
                                            @RequestParam(required = false) String q) {
        return userWorkspaceService.listImportedPayload(user.id(), city, page, size, q);
    }

    /** 语义检索用户自己的导入房源（只查独立 Qdrant，ownerUserId 隔离；平台房源互不相见） */
    @GetMapping("/imported-listings/search")
    public Map<String, Object> searchImported(@CurrentUser UserPrincipal user,
                                              @RequestParam String text,
                                              @RequestParam(defaultValue = "上海") String city,
                                              @RequestParam(required = false) Integer limit) {
        return userImportedListingSearchService.search(user.id(), text, city, limit);
    }

    /** 导入房源 AI 补全：LLM 调用地图/POI 工具补齐缺失字段，返回前端审核 */
    @PostMapping("/imported-listings/enrich")
    public Map<String, Object> enrichImported(@CurrentUser UserPrincipal user,
                                              @RequestBody(required = false) Map<String, Object> payload) {
        return userWorkspaceService.enrichImported(user.id(), payload);
    }

    /** 图片识别提取房源信息：上传 base64 截图，调 vision API 返回结构化字段 */
    @PostMapping("/imported-listings/extract")
    public Map<String, Object> extractFromImage(@CurrentUser UserPrincipal user,
                                                @RequestBody(required = false) Map<String, Object> payload) {
        return userWorkspaceService.extractFromImage(user.id(), payload);
    }

    /** 导入房源单条详情：与平台 /api/listings/{id} 同形状，详情页按 ?source=user_import 分流调用 */
    @GetMapping("/imported-listings/{listingId}")
    public Map<String, Object> importedDetail(@CurrentUser UserPrincipal user,
                                              @PathVariable String listingId,
                                              @RequestParam(defaultValue = "上海") String city) {
        return userWorkspaceService.importedDetailPayload(user.id(), city, listingId);
    }

    @PostMapping("/imported-listings")
    public Map<String, Object> saveImported(@CurrentUser UserPrincipal user,
                                            @RequestBody(required = false) Map<String, Object> payload) {
        var result = userWorkspaceService.saveImportedPayload(user.id(), payload);
        log.info("user imported-listing save userId={} ok={}", user.id(), result.get("ok"));
        return result;
    }

    @DeleteMapping("/imported-listings")
    public Map<String, Object> clearImported(@CurrentUser UserPrincipal user,
                                             @RequestParam(defaultValue = "上海") String city) {
        var result = userWorkspaceService.clearImportedPayload(user.id(), city);
        log.info("user imported-listings clear userId={} city={} removed={}", user.id(),
                result.get("city"), result.get("removed"));
        return result;
    }

    /** 单条删除自有房源（imp- 前缀全局唯一，无需 city 上下文） */
    @DeleteMapping("/imported-listings/{listingId}")
    public Map<String, Object> deleteImported(@CurrentUser UserPrincipal user,
                                              @PathVariable String listingId) {
        var result = userWorkspaceService.deleteImportedPayload(user.id(), listingId);
        log.info("user imported-listing delete userId={} listingId={} removed={}", user.id(),
                listingId, result.get("removed"));
        return result;
    }

    // ------------------------------------------------------------ notifications

    @GetMapping("/notifications")
    public Map<String, Object> listNotifications(@CurrentUser UserPrincipal user) {
        return notificationService.userListPayload(user.id());
    }

    /** 仅返回未读计数（轻量轮询用，头像红点） */
    @GetMapping("/notifications/unread-count")
    public Map<String, Object> unreadCount(@CurrentUser UserPrincipal user) {
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("unreadCount", notificationService.unreadCount(user.id()));
        return body;
    }

    @PostMapping("/notifications/read-all")
    public Map<String, Object> markAllNotificationsRead(@CurrentUser UserPrincipal user) {
        return notificationService.markAllReadPayload(user.id());
    }

    @PostMapping("/notifications/{id}/read")
    public Map<String, Object> markNotificationRead(@CurrentUser UserPrincipal user, @PathVariable Long id) {
        return notificationService.markReadPayload(user.id(), id);
    }
}
