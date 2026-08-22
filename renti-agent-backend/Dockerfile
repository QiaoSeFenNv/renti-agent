# Spring Boot 后端镜像 — 多阶段构建。
# Jenkins 只需一条 `docker build`，宿主机无需安装 Maven/JDK。
FROM maven:3.9-eclipse-temurin-21 AS builder
WORKDIR /build

# 换阿里云 Maven 源（国内 4C4G 上拉依赖快很多）。用 echo 写 settings.xml，兼容 legacy builder。
RUN mkdir -p /root/.m2 && \
    echo '<settings><mirrors><mirror><id>aliyun</id><mirrorOf>central</mirrorOf><name>Aliyun Central</name><url>https://maven.aliyun.com/repository/public</url></mirror></mirrors></settings>' \
      > /root/.m2/settings.xml

# 先拷 pom，利用层缓存拉依赖（4C4G 首次慢，增量构建快）。
COPY pom.xml .
RUN mvn -B -q dependency:go-offline
COPY src ./src
RUN mvn -B -q clean package -DskipTests

# 运行层：精简 JRE。
FROM eclipse-temurin:21-jre-jammy
WORKDIR /app

ENV TZ=Asia/Shanghai \
    LANG=C.UTF-8

# 换阿里云 Ubuntu apt 源（jammy 的源在 /etc/apt/sources.list，不存在 .d 下 .list）
RUN set -eux; \
    if [ -f /etc/apt/sources.list ]; then \
      sed -i 's|http://archive.ubuntu.com|https://mirrors.aliyun.com|g; s|http://security.ubuntu.com|https://mirrors.aliyun.com|g; s|http://ports.ubuntu.com|https://mirrors.aliyun.com|g' /etc/apt/sources.list; \
    fi
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl tzdata xz-utils \
 && rm -rf /var/lib/apt/lists/* \
 && ln -snf /usr/share/zoneinfo/$TZ /etc/localtime && echo $TZ > /etc/timezone

# Node.js 20 运行时：房源采集脚本（scripts/*_ingest.cjs）由后端以子进程调用
# （见 modules/ingestion/application/NodeCrawlerRunner）。npmmirror 镜像下载，国内快。
RUN set -eux; \
    curl -fsSL https://npmmirror.com/mirrors/node/v20.18.1/node-v20.18.1-linux-x64.tar.xz -o /tmp/node.tar.xz; \
    tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1; \
    rm -f /tmp/node.tar.xz; \
    node --version

# 采集脚本（含 lib 公共库与探测笔记）。
# 注：自如脚本需 puppeteer-core 驱动本机 Chrome，容器暂未装 Chrome——
# 自如源运行会按设计降级为 failed 任务，贝壳/链家/魔方/冠寓/Wellcee 五个源不受影响。
COPY scripts /app/scripts

COPY --from=builder /build/target/*.jar app.jar

EXPOSE 8080

# 4C4G 服务器：限堆 512m，留余量给 agent-service / postgres。
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-Xmx512m", "-jar", "app.jar"]
