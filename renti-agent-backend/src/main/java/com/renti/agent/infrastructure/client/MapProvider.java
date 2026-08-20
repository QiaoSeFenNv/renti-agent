package com.renti.agent.infrastructure.client;

/**
 * 地图服务能力接口：七个能力与 {@link AmapClient} 现有方法一一对应。
 *
 * <p>约定：所有出入参坐标一律 GCJ02；实现内部如需其它坐标系（如天地图 CGCS2000）
 * 自行转换，调用方无感。返回统一使用 {@link AmapClient.AmapResult}
 * （status ∈ success/empty/error/skipped，data 字段 camelCase）。</p>
 */
public interface MapProvider {

    /** 供应商标识：amap / tianditu */
    String name();

    /** Key 是否配置可用 */
    boolean available();

    /** 地址文本 → 坐标 */
    AmapClient.AmapResult geocode(String address, String city);

    /** 关键词联想（地点提示） */
    AmapClient.AmapResult inputtips(String keywords, String city, int limit);

    /** 坐标 → 地址 */
    AmapClient.AmapResult regeo(double longitude, double latitude);

    /** 周边 POI */
    AmapClient.AmapResult searchAround(double longitude, double latitude, int radiusMeters,
                                       String keywords, int limit);

    /** 两点驾车距离/时长 */
    AmapClient.AmapResult distance(double originLongitude, double originLatitude,
                                   double destinationLongitude, double destinationLatitude, String distanceType);

    /** 公交/地铁路线规划 */
    AmapClient.AmapResult transitRoute(double originLongitude, double originLatitude,
                                       double destinationLongitude, double destinationLatitude, String city);

    /**
     * 两点步行路线（含沿路径坐标）。
     *
     * <p>天地图未开放步行规划接口，公交结果里的步行段只给起终点两个坐标；
     * 直接画出来就是一条横穿街区的直线。本能力用于给这些步行段补真实几何，
     * 不支持的供应商返回 skipped 由路由降级到下一家。</p>
     */
    AmapClient.AmapResult walkingRoute(double originLongitude, double originLatitude,
                                       double destinationLongitude, double destinationLatitude);
}
