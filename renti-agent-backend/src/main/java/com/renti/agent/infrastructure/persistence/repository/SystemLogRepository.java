package com.renti.agent.infrastructure.persistence.repository;

import com.renti.agent.infrastructure.persistence.entity.SystemLogEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;

/** 系统日志仓储 */
public interface SystemLogRepository
        extends JpaRepository<SystemLogEntity, Long>, JpaSpecificationExecutor<SystemLogEntity> {

    /** 按类型批量删除（单条 bulk DELETE），返回删除条数 */
    long deleteByKind(String kind);
}
