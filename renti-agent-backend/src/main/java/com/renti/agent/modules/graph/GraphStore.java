package com.renti.agent.modules.graph;

/** 图谱库标识：平台图谱 / 用户导入图谱。两者物理隔离，数据与连接各自独立。 */
public enum GraphStore {
    PLATFORM,
    USER_IMPORT
}