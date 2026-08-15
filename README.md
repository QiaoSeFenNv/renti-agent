# Rentti Agent Pro

地图驱动的 AI 租房决策平台。

## 技术栈

- **后端**：Java 21 + Spring Boot 3.5 + PostgreSQL 16
- **AI 服务**：Python + LangChain + LangGraph + DeepSeek
- **前端**：React 18 + Vite + Tailwind CSS
- **向量检索**：Qdrant + Jina Embeddings
- **图数据库**：Neo4j

## 目录结构

```
renti-agent-backend/       # Java Spring Boot 后端
  agent-service/           # Python AI 服务（LangGraph 工作流）
  scripts/                 # 房源采集脚本
  src/                     # 后端源码
renti-agent-front/         # React 前端
```

## 快速启动

### 环境要求
- Java 21+
- Node.js 18+
- Python 3.11+
- PostgreSQL 16

### 1. 配置环境变量

```bash
cp .env.example .env.local
```

打开 `.env.local`，只需要填 5 项：
- `DATABASE_URL`、`DATABASE_USERNAME`、`DATABASE_PASSWORD` — PostgreSQL 连接信息
- `VITE_TIANDITU_WEB_KEY`、`TIANDITU_SERVER_KEY` — 天地图 Key（免费注册 https://www.tianditu.gov.cn）

其余所有配置（LLM / Qdrant / Neo4j / Redis / 地图 Key / 搜索引擎）**启动后**在管理后台页面填写，存入数据库即时生效，无需重启、无需配在环境变量里。

### 2. 启动 PostgreSQL（端口 55432）
```bash
pg_ctl -D path/to/data start
```

### 3. 启动后端（端口 8080）
```bash
cd renti-agent-backend
mvn spring-boot:run
```
首次启动自动建表、导入城市种子数据、创建默认管理员账号。

### 4. 启动 AI 服务（端口 8001）
```bash
cd renti-agent-backend/agent-service
uv run uvicorn app.main:app --host 127.0.0.1 --port 8001
```

### 5. 启动前端（端口 5173）
```bash
cd renti-agent-front
npm install
npm run dev
```

### 6. 配置 LLM（可选，但 AI 功能需要）

打开浏览器访问 http://localhost:5173/admin/login
- 默认管理员：`admin / admin123`
- 进入「接口提供商」页面，配置 LLM 端点（DeepSeek 等）

> LLM Key 只需在后台配置，无需写入 `.env.local`。系统启动后所有外部服务凭据均可通过管理后台配置，改后即时生效。

## 访问地址

- 前端：http://localhost:5173
- 后端 API：http://127.0.0.1:8080
- 管理后台：http://localhost:5173/admin/login

## 默认账号

- 管理员：`admin / admin123`
- 新用户：注册后验证邮箱（开发模式自动返回验证码）

## 功能特性

- 🗺️ 高德地图驱动的房源可视化搜索
- 🤖 AI 自然语言需求理解与推荐
- 📊 多维度房源评分与风险提示
- 🔍 向量检索 + 图谱增强的语义搜索
- 💬 房源智能问答（基于 LLM）
- 🎯 通勤时间分析与生活配套评估
- 📈 管理后台：数据采集、审核、观测

## 文档

- [后端架构规范](renti-agent-backend/docs/CONVENTIONS.md)
- [API 契约](renti-agent-backend/docs/API-CONTRACT.md)
- [AI 服务契约](renti-agent-backend/docs/AGENT-SERVICE-CONTRACT.md)
- [前端设计规范](renti-agent-front/docs/DESIGN-SPEC.md)

## 许可证

MIT