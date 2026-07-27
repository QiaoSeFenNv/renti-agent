# 上海新源探测结果（2026-07-26 本地 Win + Chrome + 7897）

按计划「可抓才上线」：能稳定拿到列表字段与图才注册插件。

| 源 | 入口 | 结果 | 决策 |
|---|---|---|---|
| 房天下 | `https://sh.zu.fang.com/house/` | 可抓：`dl.list.hiddenMap`，标题/价/户型/区域-商圈-小区/封面+详情相册 | **已上线** `fang_shanghai` |
| 58同城 | `https://sh.58.com/chuzu/` | antibot 验证码（proxy/直连均触发） | **跳过**，不注册空插件 |
| 我爱我家 | `https://sh.5i5j.com/zufang/` | 人机验证 / 跳转登录 | **跳过** |
| 魔方公寓 | mofang.com / mf-apartment.com 等 | 域名非公寓站或连接关闭 | **跳过** |
| 泊寓 | boyu.com / vanke / ihomeforyou | 连接关闭 | **跳过** |
| 青客 | qk365.com | 连接关闭 | **跳过** |

复测：换出口 IP、浏览器已登录态、或站点恢复公开列表后再探测；探测脚本：`scripts/probe_source.cjs`。

已实现：
- `scripts/fang_ingest.cjs` + `FangShanghaiPlugin`
- 共享 `scripts/lib/crawler_common.cjs`

## 存量相册回填复测

- 安居客详情页在 Java `HttpClient`、`curl.exe`、PowerShell `Invoke-WebRequest` 和全新无头 Chrome
  中均进入 `callback.58.com/antibot/verifycode`；代理和直连结果一致。当前出口恢复公开访问，
  或可使用已通过验证的浏览器会话后再重试，现阶段不伪造相册、不删除这些旧房源。
- 贝壳/链家/自如的部分旧详情链接返回验证码或不足 3 KB 的空壳页，回填服务按站点连续失败熔断，
  避免对目标站点持续施压。新采集任务仍在各自 Node 脚本中执行详情补图。
