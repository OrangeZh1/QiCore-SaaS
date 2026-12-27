import { test } from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import { emailTransport, tenantEmailTransport } from '../src/channels/email.mjs';

const configured = {
  EMAIL_AUTH_SEND_ENABLED: 'true',
  QICORE_SMTP_HOST: 'smtp.example.test', QICORE_SMTP_FROM: 'verify@example.test',
  QICORE_SMTP_USER: 'fixture', QICORE_SMTP_PASSWORD: 'test-only',
};
const message = { email: 'recipient@example.test', code: '240185' };

test('邮箱登录、注册、找回密码与绑定使用各自的验证文案', async () => {
  const mail = [];
  const sender = emailTransport(configured, () => ({
    async sendMail(input) { mail.push(input); return { accepted: [input.to] }; },
  }));
  for (const [purpose, label] of Object.entries({login:'登录',register:'注册账号',reset:'重置密码',bind:'绑定邮箱'})) {
    await sender.send({ ...message, purpose });
    const latest = mail.at(-1);
    assert.equal(latest.subject, label + '验证码');
    assert.ok(latest.text.includes(label) && latest.text.includes(message.code));
  }
  await assert.rejects(sender.send({ ...message, purpose: 'other' }), /EMAIL_AUTH_INPUT/);
  assert.equal(mail.length, 4);
});

test('按站点投递只连接已核验的公网地址，证书仍校验原域名', async () => {
  const site = { host: 'smtp.example.test', port: 587, from: 'sender@example.test', user: 'sender', pass: 'fixture' };
  const ip = { family: 4, address: '203.0.113.4' };
  const sender = tenantEmailTransport(site, {
    resolve: async hostname => { assert.equal(hostname, site.host); return [ip]; },
    createTransport(options) {
      assert.equal(options.host, ip.address);
      assert.equal(options.tls.servername, site.host);
      assert.equal(options.requireTLS, true);
      return { async sendMail(input) { return { accepted: [input.to] }; } };
    },
  });
  await sender.send(message);
  for (const address of ['127.0.0.1', '10.2.0.1', '169.254.169.254', '::1', '::ffff:127.0.0.1']) {
    const blocked = tenantEmailTransport(site, {
      resolve: async () => [ip, { address, family: address.includes(':') ? 6 : 4 }],
      createTransport() { assert.fail('unexpected SMTP connection'); },
    });
    await assert.rejects(blocked.send(message), /PRIVATE_NETWORK_REJECTED/);
  }
  assert.equal(tenantEmailTransport({ ...site, port: 25 }).configured, false);
});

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
