import { test } from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import { emailTransport } from '../src/channels/email.mjs';

const configured = {
  EMAIL_AUTH_SEND_ENABLED: 'true',
  QICORE_SMTP_HOST: 'smtp.example.test', QICORE_SMTP_FROM: 'verify@example.test',
  QICORE_SMTP_USER: 'fixture', QICORE_SMTP_PASSWORD: 'test-only',
};
const message = { email: 'recipient@example.test', code: '240185' };

test('邮件发送必须显式开启且配置完整', async () => {
  for (const env of [{}, { ...configured, EMAIL_AUTH_SEND_ENABLED: 'false' },
    { ...configured, QICORE_SMTP_PASSWORD: '' }, { ...configured, QICORE_SMTP_PORT: '0' },
    { ...configured, QICORE_SMTP_HOST: 'https://invalid.test' }]) {
    const transport = emailTransport(env, () => assert.fail('unexpected SMTP connection'));
    assert.equal(transport.configured, false);
    await assert.rejects(transport.send(message), /EMAIL_AUTH_NOT_READY/);
  }
});

test('邮件只发往验证地址，强制加密连接，并可在内存中生成消息', async () => {
  for (const port of [465, 587]) {
    let mail;
    const transport = emailTransport({ ...configured, QICORE_SMTP_PORT: String(port) }, options => {
      assert.equal(options.secure, port === 465);
      assert.equal(options.requireTLS, true);
      assert.ok(options.disableFileAccess && options.disableUrlAccess);
      const local = nodemailer.createTransport({ jsonTransport: true });
      return { async sendMail(data) {
        mail = JSON.parse((await local.sendMail(data)).message);
        return { accepted: [data.to], rejected: [] };
      } };
    });
    assert.equal(transport.configured, true);
    await transport.send(message);
    assert.deepEqual(mail.to.map(row => row.address), [message.email]);
    assert.equal(mail.from.address, configured.QICORE_SMTP_FROM);
    assert.ok(mail.text.includes(message.code));
    assert.ok(!mail.subject.includes(message.code));
    assert.ok(!JSON.stringify(mail).includes(configured.QICORE_SMTP_PASSWORD));
  }
});

test('拒绝多收件人和异常验证码，拒收时不给成功结果', async () => {
  let calls = 0;
  const transport = emailTransport(configured, () => ({
    async sendMail() { calls++; return { accepted: [], rejected: [message.email] }; },
  }));
  await assert.rejects(transport.send({ ...message, email: message.email + ',other@example.test' }), /EMAIL_AUTH_INPUT/);
  await assert.rejects(transport.send({ ...message, code: 'x' }), /EMAIL_AUTH_INPUT/);
  assert.equal(calls, 0);
  await assert.rejects(transport.send(message), /EMAIL_SEND_REJECTED/);
});
