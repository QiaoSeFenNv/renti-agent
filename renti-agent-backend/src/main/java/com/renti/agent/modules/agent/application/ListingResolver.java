package com.renti.agent.modules.agent.application;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import com.renti.agent.infrastructure.persistence.entity.ImportedListingEntity;
import com.renti.agent.infrastructure.persistence.entity.ListingEntity;
import com.renti.agent.infrastructure.persistence.repository.ImportedListingRepository;
import com.renti.agent.infrastructure.persistence.repository.ListingRepository;
import com.renti.agent.modules.listing.application.ImportedListingMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 统一房源读取层（共一套查询代码适配不同 type）。
 *
 * <p>平台采集房源入 {@code listings} 表，用户导入房源入 {@code imported_listings} 表；
 * 两者结构化列一致，仅物理库不同。本 Resolver 按 listingId 前缀路由：
 * {@code imp-} 前缀 → 用户导入库（userId 隔离），否则 → 平台库。返回统一的
 * {@link ResolvedListing}（标准 camelCase view + 各自的实体），读侧各服务不再关心数据源。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ListingResolver {

    /** 导入房源业务 ID 前缀（决策：ID 前缀路由） */
    public static final String USER_IMPORT_PREFIX = "imp-";

    private final ListingRepository listingRepository;
    private final ImportedListingRepository importedListingRepository;
    private final ImportedListingMapper importedListingMapper;

    public static boolean isUserImport(String listingId) {
        return listingId != null && listingId.startsWith(USER_IMPORT_PREFIX);
    }

    /** 统一房源视图：type = platform | user_import */
    public record ResolvedListing(
            String type,
            String listingId,
            String city,
            Map<String, Object> listing,
            ListingEntity platform,
            ImportedListingEntity imported) {

        public boolean isImported() {
            return imported != null;
        }

        public boolean isPlatform() {
            return platform != null;
        }

        public String title() {
            var value = listing == null ? null : listing.get("title");
            return AgentPayloads.text(value, listingId);
        }
    }

    /**
     * 按业务 ID 解析房源。imported 必须带 userId（用户隔离），city 可选（缺省跨城市查找）。
     */
    @Transactional(readOnly = true)
    public Optional<ResolvedListing> resolve(String listingId, Long userId, String city) {
        var id = AgentPayloads.text(listingId);
        if (id.isEmpty()) {
            return Optional.empty();
        }
        if (isUserImport(id)) {
            if (userId == null) {
                return Optional.empty();
            }
            var imported = findByUser(userId, id, city).orElse(null);
            if (imported == null) {
                return Optional.empty();
            }
            return Optional.of(new ResolvedListing(
                    "user_import", imported.getListingId(), imported.getCity(),
                    importedListingMapper.listingPayload(imported), null, imported));
        }
        var entity = listingRepository.findById(id)
                .filter(row -> "active".equals(row.getStatus()))
                .orElse(null);
        if (entity == null) {
            return Optional.empty();
        }
        return Optional.of(new ResolvedListing(
                "platform", entity.getListingId(), entity.getCity(),
                AgentPayloads.listingMap(entity), entity, null));
    }

    /** 批量解析（agent 收藏对比等），跳过解析不到的 id，≤ 上限 */
    @Transactional(readOnly = true)
    public List<ResolvedListing> resolveAll(List<String> listingIds, Long userId, int limit) {
        var out = new ArrayList<ResolvedListing>();
        for (var id : listingIds) {
            if (out.size() >= limit) {
                break;
            }
            resolve(id, userId, null).ifPresent(out::add);
        }
        return out;
    }

    /**
     * 统一渲染实体：平台返回真实实体，导入返回内存态合成实体（绝不落库为平台房源）。
     * 供详情渲染 / 通勤分析 / AI 洞察复用平台侧同一套逻辑。
     */
    public ListingEntity viewEntity(ResolvedListing resolved) {
        return resolved.isPlatform() ? resolved.platform() : importedListingMapper.syntheticListing(resolved.imported());
    }

    /**
     * 把分析/洞察结果落回正确的库：平台写 listings，导入写 imported_listings
     * （raw 缓存 + 结构化补全字段）。
     */
    @Transactional
    public void persistAnalysis(ResolvedListing resolved, ListingEntity view) {
        if (resolved.isPlatform()) {
            listingRepository.save(view);
            listingRepository.flush();
            return;
        }
        importedListingMapper.applySyntheticResults(resolved.imported(), view);
        importedListingRepository.save(resolved.imported());
        importedListingRepository.flush();
    }

    /** 用户全部导入房源（跨城市），供 dataScope=all 检索合并 */
    @Transactional(readOnly = true)
    public List<ResolvedListing> userImports(Long userId) {
        if (userId == null) {
            return List.of();
        }
        return importedListingRepository.findByUserIdOrderByUpdatedAtDesc(userId).stream()
                .map(row -> new ResolvedListing(
                        "user_import", row.getListingId(), row.getCity(),
                        importedListingMapper.listingPayload(row), null, row))
                .toList();
    }

    private Optional<ImportedListingEntity> findByUser(Long userId, String listingId, String city) {
        if (city != null && !city.isBlank()) {
            var scoped = importedListingRepository.findByUserIdAndCityAndListingId(userId, city, listingId);
            if (scoped.isPresent()) {
                return scoped;
            }
        }
        return importedListingRepository.findByUserIdAndListingId(userId, listingId);
    }
}
