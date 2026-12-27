import nodemailer from 'nodemailer';
import { z } from 'zod';

// Operator-owned SMTP settings only. Tenant and consumer inputs never select a relay.
const settings = z.object({
  host: z.string().trim().min(1).max(253).regex(/^[a-zA-Z0-9.-]+$/),
  port: z.coerce.number().int().min(1).max(65535),
  from: z.email().max(254),
  user: z.string().min(1).max(512),
  pass: z.string().min(1),
});

export function emailTransport(env = process.env, createTransport = nodemailer.createTransport) {
  const parsed = settings.safeParse({
    host: env.QICORE_SMTP_HOST,
    port: env.QICORE_SMTP_PORT ?? '465',
    from: env.QICORE_SMTP_FROM,
    user: env.QICORE_SMTP_USER,
    pass: env.QICORE_SMTP_PASSWORD,
  });
  if (env.EMAIL_AUTH_SEND_ENABLED !== 'true' || !parsed.success) {
    return { configured: false, async send() { throw Error('EMAIL_AUTH_NOT_READY'); } };
  }

  const { host, port, from, user, pass } = parsed.data;
  const smtp = createTransport({
    host, port, auth: { user, pass },
    secure: port === 465, requireTLS: true,
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000,
    disableFileAccess: true, disableUrlAccess: true, logger: false, debug: false,
  });
  return {
    configured: true,
    async send({ email, code }) {
      if (!z.email().max(254).safeParse(email).success || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
        throw Error('EMAIL_AUTH_INPUT');
      }
      const sent = await smtp.sendMail({
        from, to: email, subject: '绑定邮箱验证码',
        text: '你的邮箱绑定验证码是 ' + code + '，10 分钟内有效。请勿将验证码告诉他人。若非本人操作，请忽略本邮件。',
      });
      if (sent.accepted?.length !== 1 || sent.rejected?.length) throw Error('EMAIL_SEND_REJECTED');
    },
  };
}
