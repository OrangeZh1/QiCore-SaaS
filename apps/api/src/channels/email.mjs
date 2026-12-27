import nodemailer from 'nodemailer';
import { z } from 'zod';
import { publicAddress } from '../storage/providers.mjs';
const subjects = { bind: '绑定邮箱', register: '注册账号', login: '登录', reset: '重置密码' };

// The consumer never supplies transport options. Only use a verified site configuration.
const settings = z.object({
  host: z.string().trim().min(1).max(253).regex(/^[a-zA-Z0-9.-]+$/),
  port: z.coerce.number().int().min(1).max(65535),
  from: z.email().max(254),
  user: z.string().min(1).max(512),
  pass: z.string().min(1),
});

export function emailTransport(env, createTransport = nodemailer.createTransport) {
  return createSender(env.EMAIL_AUTH_SEND_ENABLED === 'true' ? {
    host: env.QICORE_SMTP_HOST,
    port: env.QICORE_SMTP_PORT ?? '465',
    from: env.QICORE_SMTP_FROM,
    user: env.QICORE_SMTP_USER,
    pass: env.QICORE_SMTP_PASSWORD,
  } : null, createTransport);
}

function createSender(config, createTransport) {
  const parsed = settings.safeParse(config);
  if (!parsed.success) {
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
    async send({ email, code, purpose = 'bind' }) {
      if (!Object.hasOwn(subjects, purpose) || !z.email().max(254).safeParse(email).success || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
        throw Error('EMAIL_AUTH_INPUT');
      }
      const sent = await smtp.sendMail({
        from, to: email, subject: subjects[purpose] + '验证码',
        text: '你正在' + subjects[purpose] + '，验证码为 ' + code + '，10 分钟内有效。请勿将验证码告诉他人。若非本人操作，请忽略本邮件。',
      });
      if (sent.accepted?.length !== 1 || sent.rejected?.length) throw Error('EMAIL_SEND_REJECTED');
    },
  };
}

// Pin the checked DNS result for the connection, preserving the configured hostname
// for SNI and certificate verification on both TLS and STARTTLS.
export function tenantEmailTransport(config, { resolve, createTransport = nodemailer.createTransport } = {}) {
  const host = config.host;
  return createSender([465, 587].includes(config.port) ? config : null, options => ({
    async sendMail(message) {
      const answer = await publicAddress({ hostname: host }, resolve);
      if (answer.family === 6 && !/^[23][0-9a-f]{3}:/i.test(answer.address)) throw Error('PRIVATE_NETWORK_REJECTED');
      const smtp = createTransport({ ...options, host: answer.address, tls: { servername: host } });
      return smtp.sendMail(message);
    },
  }));
}
