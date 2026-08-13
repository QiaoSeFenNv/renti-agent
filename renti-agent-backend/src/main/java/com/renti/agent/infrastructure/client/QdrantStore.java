package com.renti.agent.infrastructure.client;

/**
 * 向量库标识：平台房源库 / 用户导入房源库。
 * 两者物理隔离（独立 collection 与连接），检索隔离策略与索引 schema 各自不同。
 */
public enum QdrantStore {
    PLATFORM,
    USER_IMPORT
}
