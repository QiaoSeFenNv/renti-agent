# Renti Agent Pro

[![Version](https://img.shields.io/badge/version-2.0.0-blue?style=flat-square)](#)
[![Java](https://img.shields.io/badge/Java-21-orange?style=flat-square&logo=openjdk&logoColor=white)](https://www.oracle.com/java/)
[![Spring Boot](https://img.shields.io/badge/Spring%20Boot-3.5-green?style=flat-square&logo=springboot&logoColor=white)](https://spring.io/projects/spring-boot)
[![React](https://img.shields.io/badge/React-18-61dafb?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![Python](https://img.shields.io/badge/Python-3.12+-3776ab?style=flat-square&logo=python&logoColor=white)](https://www.python.org/)

地图驱动的 AI 租房决策平台。

Renti Agent Pro 将房源数据、地图位置、通勤路线、生活配套和大语言模型结合到一个工作台中：用户可以用自然语言描述租房需求，在地图上筛选和比较房源；系统也提供房源详情分析、智能问答、收藏管理，以及面向运营人员的数据采集、审核、检索和观测后台。

------

## 🖼️ 界面预览

### 🏡 首页

![首页](assets/images/首页.png)

### 🗺️ 城市地图工作台

![城市地图工作台](assets/images/城市工作台.png)

### 🏠 房源详情与 AI 分析

![房源详情与 AI 分析](assets/images/房源详情.png)

### 💬 房源智能问答

![房源智能问答](assets/images/房源问答.png)

### 🛠️ 管理后台

![管理后台](assets/images/后台管理.png)


## ✨ 功能亮点

- 🗺️ **地图驱动搜索**：按城市、地点、半径和房源条件检索，在地图与列表之间联动查看。
- 🤖 **自然语言找房**：使用 LangGraph 编排需求解析、地点定位、房源检索、融合排序和结果总结。
- 🔍 **多路检索增强**：SQL 条件检索与向量语义检索结合，并可使用 Qdrant 与 Neo4j 补充语义和关系上下文。
- 📊 **多维度决策信息**：展示租金、户型、面积、距离、通勤、周边配套、推荐分数和风险提示。
- 🚇 **通勤与生活配套分析**：支持常用地点锚点（如“家”“公司”）、公交/地铁优先的通勤查询，以及周边 POI 查询。
- 🧠 **房源 AI 洞察**：对房源进行价值、居住环境和通勤维度的结构化分析，并保留分析来源与工具轨迹。
- 💬 **房源智能问答**：围绕当前房源查询相似房源、关联房源、收藏对比、周边设施和通勤信息；对话支持持久记忆。
- 📥 **自有房源导入**：支持用户导入候选房源，切换到仅分析自有数据的工作模式。
- ❤️ **个人工作台**：管理收藏、搜索历史、导入房源、通知、常用地点和搜索偏好。
- 🛠️ **运营管理后台**：覆盖用户、房源、采集审核、导入房源、检索管线、向量库、图谱、Redis、审计、Agent trace、日志和公告管理。
- ⚙️ **后台配置集成服务**：LLM、RAG、图数据库、Redis、地图服务和搜索引擎等配置可在管理后台维护，避免把外部凭据提交到代码仓库。

## 🧱 技术栈

| 层次 | 技术 |
| --- | --- |
| 前端 | React 18、Vite、Tailwind CSS、React Router、Zustand |
| 地图 | 高德地图 JS API、天地图瓦片、Leaflet（按构建配置选择） |
| 业务后端 | Java 21、Spring Boot 3.5、Spring Data JPA、PostgreSQL 16 |
| AI 服务 | Python 3.12+、FastAPI、LangChain、LangGraph、Uvicorn |
| 语义检索 | Qdrant、Embedding 服务、可选 RAG 重排策略 |
| 图谱与缓存 | Neo4j、Redis（可选增强服务） |
| 部署 | Docker、Docker Compose、Nginx、Jenkins、GHCR 镜像 |

## 🏗️ 系统架构

```text
┌────────────────────┐       /api        ┌──────────────────────┐
│ React + Vite 前端   │ ───────────────▶ │ Spring Boot 后端      │
│ 地图工作台/管理后台 │                  │ 认证/房源/检索/管理 API │
└────────────────────┘                  └──────────┬───────────┘
                                                    │ HTTP
                                                    ▼
                                         ┌──────────────────────┐
                                         │ FastAPI Agent 服务    │
                                         │ LangGraph 工作流      │
                                         │ 搜索/分析/问答/导入补全 │
                                         └──────────┬───────────┘
                                                    │
                    ┌───────────────────────────────┼──────────────────────────────┐
                    ▼                               ▼                              ▼
              PostgreSQL                       Qdrant / Neo4j                 地图与 LLM 服务
              业务数据与会话                    语义检索与关系图谱                 外部集成
```

AI 搜索的核心流程如下：

```text
parse_intent
    → resolve_center
    → SQL + 向量并行检索
    → 结果融合与排序
    → 图谱关系补充
    → 推荐结果与自然语言总结
```

房源详情分析和房源问答分别由独立的 LangGraph 工作流处理。Agent 服务通过后端内部工具接口访问房源、地图、通勤、POI、收藏和图谱数据，前端可以展示工具调用轨迹，便于理解结果来源。

## 📁 项目结构

```text
.
├── README.md
├── .env.example                 # Docker Compose 生产部署模板
├── docker-compose.prod.yml      # PostgreSQL、Agent、Backend、Front、Nginx
├── nginx/
│   └── renti-gateway.conf       # /api 反代后端，其他请求转发前端
├── Jenkinsfile                  # 构建、推送镜像和部署流水线
├── renti-agent-backend/
│   ├── src/main/java/com/renti/agent/
│   │   ├── modules/              # auth、listing、search、agent、rag、graph 等业务模块
│   │   ├── infrastructure/       # JPA entity、repository 等持久化代码
│   │   └── common/               # 配置、异常、响应和通用组件
│   ├── src/main/resources/
│   │   ├── application.yml
│   │   └── seed/                  # 城市、用户和平台配置种子数据
│   ├── agent-service/
│   │   ├── app/main.py            # FastAPI 入口
│   │   ├── app/graphs/             # LangGraph 工作流
│   │   └── app/tools.py            # 回调 Spring Boot 的 Agent 工具
│   └── README.md
└── renti-agent-front/
    ├── src/pages/                 # 用户端和管理端页面
    ├── src/components/            # UI 与站点组件
    ├── src/features/              # 地图、房源、管理等领域功能
    ├── src/services/              # API 封装
    ├── src/store/                 # Zustand 状态
    ├── docs/DESIGN-SPEC.md        # 前端设计与页面约定
    └── README.md
```

## 📥 快速启动

### 环境要求

- Java 21+
- Maven 3.9+
- Node.js 18+（推荐 Node.js 20）
- Python 3.12+
- [uv](https://docs.astral.sh/uv/)
- PostgreSQL 16+

Qdrant、Neo4j、Redis 和 LLM 服务属于增强能力或外部集成，不是所有基础页面都必须同时启用；但自然语言搜索、房源 AI 分析和智能问答需要在管理后台配置可用的 LLM。

### 1. 准备 PostgreSQL

本地开发配置默认连接 `127.0.0.1:55432`。请准备 PostgreSQL 16 实例，并按本机情况调整 `renti-agent-backend/src/main/resources/application.yml` 中的数据库连接配置。

使用 `pg_ctl` 的示例：

```bash
pg_ctl -D <postgres-data-dir> \
  -o "-p 55432 -c listen_addresses=127.0.0.1" \
  start
```

> `application.yml` 中的默认数据库参数仅适合本地开发。部署到服务器时请使用独立数据库账号和强密码，不要沿用开发环境凭据。

### 2. 启动 Spring Boot 后端

```bash
cd renti-agent-backend
mvn spring-boot:run
```

后端默认监听 `8080`。首次启动会自动建表，并初始化默认管理员和平台配置；部分环境还会执行仓库内的城市、用户等种子数据导入。

### 3. 启动 Python Agent 服务

新开一个终端：

```bash
cd renti-agent-backend/agent-service
uv run uvicorn app.main:app --host 127.0.0.1 --port 8001
```

Agent 服务默认监听 `8001`，健康检查地址为 `http://127.0.0.1:8001/health`。Spring Boot 默认通过 `http://127.0.0.1:8001` 调用它；如果修改端口，请同步修改后端的 `renti.agent.base-url` 配置。

### 4. 配置前端地图 Key

地图工作台需要构建期地图 Key。创建 `renti-agent-front/.env.local`，根据使用的地图服务选择一组配置：

```dotenv
# 默认方案：天地图瓦片 + Leaflet
VITE_MAP_PROVIDER=tianditu
VITE_TIANDITU_WEB_KEY=你的天地图浏览器端Key
```

如果使用高德地图：

```dotenv
VITE_MAP_PROVIDER=amap
VITE_AMAP_JS_KEY=你的高德JS_API_Key
VITE_AMAP_SECURITY_JS_CODE=你的高德安全密钥
```

### 5. 启动 React 前端

新开一个终端：

```bash
cd renti-agent-front
npm install
npm run dev
```

前端默认监听 `5173`，开发服务器会把 `/api` 请求代理到 `http://127.0.0.1:8080`。

## 🌐 访问地址

- 用户端：<http://127.0.0.1:5173>
- 城市选择：<http://127.0.0.1:5173/cities>
- 管理后台：<http://127.0.0.1:5173/admin/login>
- Spring Boot API：<http://127.0.0.1:8080>
- 后端健康检查：<http://127.0.0.1:8080/api/health>
- Agent 健康检查：<http://127.0.0.1:8001/health>

### 默认管理员

```text
用户名：admin
密码：admin123
```

首次登录后请立即修改密码。普通用户可从 `/register` 注册；开发环境下的邮箱验证流程以当前后端配置和接口返回为准。

## ⚙️ 集成配置

除本地数据库连接、服务地址和前端地图构建参数外，系统的外部集成配置主要保存在数据库的 `platform_config` 中，并通过管理后台维护：

- **LLM**：DeepSeek 或其他兼容接口的 Base URL、模型和密钥
- **RAG / 向量库**：Qdrant、Embedding、候选池和重排策略
- **图数据库**：Neo4j 连接信息与同步配置
- **Redis**：缓存或分片连接配置
- **地图与搜索**：服务端地理编码、路线、POI 和联网搜索配置
- **工作台**：默认排序、分页大小和可用模型选项

> `.env.example` 是生产 Docker Compose 的部署模板，不是本地 `mvn spring-boot:run` 会自动加载的配置文件。不要把真实密钥、密码或 Token 提交到 Git。

## 🐳 Docker Compose 部署

仓库提供由 Nginx 统一入口的生产 Compose 编排，包括 PostgreSQL、Spring Boot、Python Agent、前端和网关 Nginx。

```bash
cp .env.example .env
# 编辑 .env，至少填写：
# POSTGRES_PASSWORD
# RENTI_INTERNAL_TOKEN
# VITE_MAP_PROVIDER
# VITE_TIANDITU_WEB_KEY 或高德地图构建参数

docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f backend
```

部署后通过服务器域名访问前端，Nginx 会将 `/api/` 转发到 Spring Boot，其余路径转发给前端 SPA。

> 生产部署使用的前端地图 Key 会在镜像构建阶段注入；修改地图 Key 后需要重新构建前端镜像。LLM、Qdrant、Neo4j、Redis 等集成凭据按当前部署约定在管理后台配置。

## 🧪 开发与测试

后端单元测试：

```bash
cd renti-agent-backend
mvn test
```

前端构建与检查：

```bash
cd renti-agent-front
npm run lint
npm run build
```

## 

## ⚠️ 数据与使用说明

房源价格、库存、图片、交通和周边信息可能随时间变化；AI 生成的推荐、评分和风险提示仅用于信息整理与辅助决策，不能替代线下看房、合同审阅或专业意见。实际信息请以房源方及线下核实结果为准。

使用采集、导入和联网搜索能力时，请遵守数据来源网站的服务条款、版权要求和适用法律，仅处理有权访问和使用的数据。

当前仓库未附带独立 `LICENSE` 文件，使用、修改或分发前请确认项目授权范围。

## 🤝 致谢

感谢 linux.do 社区提供的中文 AI 与技术交流环境，以及开源生态中 React、Spring Boot、LangChain、LangGraph、Qdrant、Neo4j 等项目。
