package com.renti.agent.infrastructure.persistence.repository;

import java.util.List;

import com.renti.agent.infrastructure.persistence.entity.FeedbackEntity;
import org.springframework.data.jpa.repository.JpaRepository;

/** 用户反馈仓储 */
public interface FeedbackRepository extends JpaRepository<FeedbackEntity, Long> {

    List<FeedbackEntity> findAllByOrderByCreatedAtDescIdDesc();

    List<FeedbackEntity> findByUserIdOrderByCreatedAtDescIdDesc(Long userId);

    long countByReadFalse();
}
