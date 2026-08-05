package com.renti.agent.modules.user.application;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.infrastructure.client.AmapClient;
import com.renti.agent.infrastructure.client.MapProvider;
import com.renti.agent.infrastructure.persistence.entity.UserSavedPlaceEntity;
import com.renti.agent.infrastructure.persistence.repository.UserSavedPlaceRepository;
import com.renti.agent.modules.search.application.PlaceService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import static com.renti.agent.modules.search.application.SearchSupport.asMap;
import static com.renti.agent.modules.search.application.SearchSupport.cleanText;
import static com.renti.agent.modules.search.application.SearchSupport.firstNonEmpty;
import static com.renti.agent.modules.search.application.SearchSupport.str;

/**
 * 用户常用地点：支持地址文本（geocode 补坐标）或地图选点坐标（regeo 补地址）两种保存路径。
 * 同一用户同 label upsert 覆盖（"家"只有一个）。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class UserSavedPlaceService {

    private static final int MAX_PLACES_PER_USER = 20;

    private final UserSavedPlaceRepository repository;
    private final PlaceService placeService;
    private final MapProvider amapClient;

    @Transactional(readOnly = true)
    public Map<String, Object> listPayload(Long userId) {
        var places = new ArrayList<Map<String, Object>>();
        for (var entity : repository.findByUserIdOrderByUpdatedAtDesc(userId)) {
            places.add(placeRow(entity));
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("places", places);
        body.put("total", places.size());
        return body;
    }

    @Transactional
    public Map<String, Object> savePayload(Long userId, Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var label = cleanText(source.get("label"), 40);
        if (label.isEmpty()) {
            return error("label_required", "请给这个地点起个名字，比如“家”或“公司”。");
        }
        var city = firstNonEmpty(cleanText(source.get("city"), 40), "上海");
        var address = cleanText(source.get("address"), 200);
        var longitude = doubleOrNull(source.get("longitude"));
        var latitude = doubleOrNull(source.get("latitude"));

        if (longitude == null || latitude == null) {
            if (address.isEmpty()) {
                return error("address_or_location_required", "需要提供地址文本或地图坐标。");
            }
            var geocoded = placeService.resolveLocationGeocodePayload(Map.of("city", city, "address", address));
            if (!Boolean.TRUE.equals(geocoded.get("ok"))) {
                return error("geocode_failed", "无法解析地址：" + address);
            }
            var location = asMap(geocoded.get("location"));
            longitude = doubleOrNull(location.get("longitude"));
            latitude = doubleOrNull(location.get("latitude"));
            address = firstNonEmpty(str(location.get("label")), address);
            city = firstNonEmpty(str(location.get("city")), city);
            if (longitude == null || latitude == null) {
                return error("geocode_failed", "地址解析结果缺少坐标：" + address);
            }
        } else if (address.isEmpty()) {
            var regeo = amapClient.regeo(longitude, latitude);
            if (regeo.isSuccess()) {
                address = firstNonEmpty(str(regeo.dataMap().get("label")), "地图选点");
                city = firstNonEmpty(str(regeo.dataMap().get("city")), city);
            } else {
                address = "地图选点（" + longitude + "," + latitude + "）";
            }
        }

        var entity = repository.findByUserIdAndLabel(userId, label).orElse(null);
        if (entity == null) {
            if (repository.findByUserIdOrderByUpdatedAtDesc(userId).size() >= MAX_PLACES_PER_USER) {
                return error("too_many_places", "常用地点最多保存 " + MAX_PLACES_PER_USER + " 个。");
            }
            entity = new UserSavedPlaceEntity();
            entity.setUserId(userId);
            entity.setLabel(label);
        }
        entity.setAddress(address);
        entity.setCity(city);
        entity.setLongitude(longitude);
        entity.setLatitude(latitude);
        entity.setUpdatedAt(OffsetDateTime.now());
        var saved = repository.save(entity);

        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("place", placeRow(saved));
        body.put("summary", "已保存常用地点“" + label + "”：" + address);
        return body;
    }

    @Transactional
    public Map<String, Object> deletePayload(Long userId, Long id) {
        var removed = repository.deleteByUserIdAndId(userId, id);
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("removed", removed > 0);
        return body;
    }

    /** 内部工具端点使用：按 userId 返回精简地点列表 */
    @Transactional(readOnly = true)
    public List<Map<String, Object>> internalPlaces(Long userId) {
        var places = new ArrayList<Map<String, Object>>();
        if (userId == null || userId <= 0) {
            return places;
        }
        for (var entity : repository.findByUserIdOrderByUpdatedAtDesc(userId)) {
            places.add(placeRow(entity));
        }
        return places;
    }

    private static Map<String, Object> placeRow(UserSavedPlaceEntity entity) {
        var row = new LinkedHashMap<String, Object>();
        row.put("id", entity.getId());
        row.put("label", entity.getLabel());
        row.put("address", entity.getAddress());
        row.put("city", entity.getCity());
        row.put("longitude", entity.getLongitude());
        row.put("latitude", entity.getLatitude());
        row.put("updatedAt", entity.getUpdatedAt());
        return row;
    }

    private static Map<String, Object> error(String code, String summary) {
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", false);
        body.put("code", code);
        body.put("summary", summary);
        return body;
    }

    private static Double doubleOrNull(Object value) {
        if (value == null || "".equals(value)) {
            return null;
        }
        try {
            return Double.parseDouble(String.valueOf(value));
        } catch (NumberFormatException exception) {
            return null;
        }
    }
}
