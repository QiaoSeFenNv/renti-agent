# 上海房源采集源现状（2026-07-29 实测）

平台定位是**中转聚合**：只收简介信息（名称、租金、地理位置、1-2 张真实房源图），
详情跳原站。发布门槛见 `ListingQualityPolicy`（必填 6 项 + 有效房源图 ≥ 1 张）。

## 在线源（六个，只采上海）

| 源 | provider | 采集入口 | 脚本 | 详情页匿名可开 |
|---|---|---|---|---|
| 贝壳找房 | `beike` | `GET app.api.ke.com/Rentplat/v1/house/list?city_id=310000&offset=N&limit=30`，匿名开放，上海 total≈46000，offset 上限 3000 | `beike_api_ingest.cjs --brand beike` | ❌ 登录墙 |
| 链家 | `lianjia` | 同一接口，`app_source_brand_name === '链家'` 切出 | `beike_api_ingest.cjs --brand lianjia` | ❌ 登录墙 |
| 自如 | `ziroom` | `sh.ziroom.com/z/` 无头渲染 + 雪碧图价格解码 | `ziroom_ingest.cjs` | ✅ JS 挑战，真实浏览器可过 |
| 魔方公寓 | `mofang` | 列表 `POST legacy.52mf.com/pc-api/es/v1/listStoreByEsSearchBaseDataForPc`；详情 `POST /pc-api/store/v1/findStoreDetail?storeCode=` | `mofang_ingest.cjs` | ✅ |
| 龙湖冠寓 | `guanyu` | `www.iguanyu.com/sh/houselist` 与 `/sh/guanyudetail/73/{itemId}` 的 Nuxt SSR 负载 | `guanyu_ingest.cjs` | ✅ |
| Wellcee | `wellcee` | `__sitemap__/global-houses.xml` → 详情页内嵌 schema.org `RealEstateListing` | `wellcee_ingest.cjs` | ✅ |

品牌公寓（魔方/冠寓）公开面只到「门店(项目) × 房型」粒度，单间房号需登录 App，故每个房型一条房源。

### 各源的关键坑

- **贝壳/链家**：PC 站所有子路径（`/zufang/pg2`、`/zufang/jingan`、详情页）302 到 `clogin.ke.com`，
  带完整 session cookie + Referer 仍然 302；`m.ke.com` 返回无正文空壳 SPA。所以只有 App 列表接口这条路，
  且**详情页对未登录用户不可用**——跳转链接给 `pc_url`，App deeplink 存在 `listing.raw.detail_scheme`。

  **分桶只认 `condition` 参数**：`rent_price_min` / `rent_price_max` / `district_id` / `bizcircle_id` /
  `price_min` / `filters` 这类参数**全部被接口忽略**（total 恒为全城 40902，返回的还是同一页），
  别再往那个方向试。真正生效的是 `condition=`，取值就是 ke.com PC 站的 URL 段：

  | 维度 | 取值 | 实测 |
  |---|---|---|
  | 租金档 | `rp1`…`rp8` | 334 / 2634 / 6096 / 8542 / 8095 / 7411 / 10443 / 2049，八档相加≈全城 |
  | 行政区 | 拼音 `pudong`/`minhang`/`xuhui`/`jingan`… | 16 个相加正好 40902，互不重叠 |
  | 居室 | `l1`…`l4` | l1=15542、l2=8365 |
  | 租型 | `rt200600000001`（整租）/ `…02`（合租） | 40773 / 129 |

  **多条件用斜杠拼接**（`condition=pudong/rp7` → 2273）。写成 `pudongrp7` 会退化成不过滤（40904），
  写成 `rp7pudong` 只认前一个（10444）。行政区 × 租金档 = 128 个桶，最大桶 2273 条，全在 offset 3000 以内，
  这才是把全城 4 万条铺满的正确姿势。

  图片只用列表页 `list_picture`（`house_type_tags` 里是 ~2KB 标签图标，不是房源图）；
  房源图都在 `ke-image.ljcdn.com`，尺寸档要换成 `.780x439.jpg` 而不是剥掉——
  `/lease-image/` 剥掉可用，但 `/110000-inspection/` 剥掉会 403。
- **自如**：价格雪碧图每次请求轮换 PNG，靠 `lib/ziroom_price.cjs` 字形模板匹配动态解码。
- **魔方**：详情接口有频控，间隔 <2s 返回非 JSON 拒绝页，3.5s 稳定；列表 `pageSize>100` 返回空数组；
  城市固定上海（传 cityCode/cityId/baseCityCode 都无效）。约一成门店地址不带「上海市」前缀而直接以区名开头。
- **冠寓**：坐标是 GCJ-02（抽 4 个项目与高德 geocode 比对，最小残差 0m、最大 239m）。
  OSS 原图 4-6MB，卡片统一压到 `?x-oss-process=image/resize,s_1080`（约 340KB）。
- **Wellcee**：网页端**没有**房源列表页，`/api/v3/frontend/*` 列表类接口一律「验签未通过」，
  签名由 SSR 端持有、前端 JS 里没有。sitemap 是全国的（1.2 万条，上海约占两成），
  脚本用 `scripts/.wellcee-cursor.json` 记已扫 id 续跑。
  坐标是**百度 BD-09**：与高德 geocode 稳定相差 800-1100m 且方向一致，
  按 BD-09 → GCJ-02 换算后残差降到 0-195m。相册 URL 带 `?e=&token=` 会过期，去掉即可长期访问；
  房源图在 `hp.wellcee.com`（新）与 `imageN.wellcee.com`（旧），`hsp`/`static` 是文章素材、`qnimg1` 是头像。

各源的房源图白名单同时落在 `ListingQualityPolicy.IMAGE_RULES`（Java）与
`crawler_common.cjs` 的 `PROVIDER_IMAGE_RULES`（脚本），**改一处必须同步另一处**。

## 已下线 / 不做

| 源 | 原因 |
|---|---|
| 房天下 | 不在目标站点清单内，代码与数据已于 2026-07-29 全部删除 |
| 58 同城 / 安居客 | `callback.58.com/antibot/verifycode` 验证码，直连与代理均触发 |
| 我爱我家 | 人机验证 / 跳转登录 |
| 泊寓 / 青客 | 域名不可达 |
| 豆瓣 / 小红书 | UGC 源，已退出 |

## 复测方式

`scripts/probe_source.cjs`（单站可达性）、`scripts/competition_probe.cjs`（分页递归收敛性，只抓不导入）。
