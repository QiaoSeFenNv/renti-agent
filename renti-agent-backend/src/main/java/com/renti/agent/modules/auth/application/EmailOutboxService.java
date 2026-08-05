package com.renti.agent.modules.auth.application;

import java.time.OffsetDateTime;

import com.renti.agent.infrastructure.persistence.entity.EmailOutboxEntity;
import com.renti.agent.infrastructure.persistence.repository.EmailOutboxRepository;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import jakarta.mail.internet.InternetAddress;
import lombok.extern.slf4j.Slf4j;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 发信服务：始终写入 email_outbox 表；若配置中心开启了 SMTP（auth.smtp）则真实投递，
 * 投递成功标记 sent=true，失败记录 error 供排查。未配置 SMTP 时保持旧的写表 + 日志行为（开发态）。
 */
@Slf4j
@Service
public class EmailOutboxService {

    private final EmailOutboxRepository emailOutboxRepository;
    private final IntegrationSettingsService integrationSettings;

    public EmailOutboxService(EmailOutboxRepository emailOutboxRepository,
                              IntegrationSettingsService integrationSettings) {
        this.emailOutboxRepository = emailOutboxRepository;
        this.integrationSettings = integrationSettings;
    }

    @Transactional
    public void send(String recipient, String purpose, String subject, String body) {
        var mail = new EmailOutboxEntity();
        mail.setRecipient(recipient);
        mail.setPurpose(purpose);
        mail.setSubject(subject);
        mail.setBody(body);
        var saved = emailOutboxRepository.save(mail);

        var smtp = integrationSettings.auth().smtp();
        if (smtp.enabled() && !smtp.host().isBlank()) {
            try {
                deliver(smtp, recipient, subject, body);
                saved.setSent(true);
                saved.setSentAt(OffsetDateTime.now());
                emailOutboxRepository.save(saved);
                log.info("[email] sent via smtp purpose={} recipient={}", purpose, recipient);
            } catch (Exception e) {
                saved.setError(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
                emailOutboxRepository.save(saved);
                log.warn("[email] smtp deliver failed purpose={} recipient={}: {}", purpose, recipient, e.getMessage());
            }
        } else {
            log.info("[email-outbox] purpose={} recipient={} subject={} (smtp not configured, queued only)",
                    purpose, recipient, subject);
        }
    }

    private void deliver(IntegrationSettingsService.MailSettings smtp, String to, String subject, String body) throws Exception {
        var sender = new JavaMailSenderImpl();
        sender.setHost(smtp.host());
        sender.setPort(smtp.port());
        if (!smtp.username().isBlank()) {
            sender.setUsername(smtp.username());
            sender.setPassword(smtp.password());
        }
        var props = sender.getJavaMailProperties();
        props.put("mail.smtp.auth", smtp.username().isBlank() ? "false" : "true");
        props.put("mail.smtp.ssl.enable", String.valueOf(smtp.ssl()));
        int timeoutMs = (int) Math.round(smtp.timeoutSeconds() * 1000);
        props.put("mail.smtp.timeout", String.valueOf(timeoutMs));
        props.put("mail.smtp.connectiontimeout", String.valueOf(timeoutMs));
        props.put("mail.smtp.writetimeout", String.valueOf(timeoutMs));

        var message = sender.createMimeMessage();
        var helper = new MimeMessageHelper(message, "UTF-8");
        helper.setFrom(new InternetAddress(smtp.from().isBlank() ? "noreply@renti.local" : smtp.from()));
        helper.setTo(new InternetAddress(to));
        helper.setSubject(subject);
        helper.setText(body, "UTF-8");
        sender.send(message);
    }
}
