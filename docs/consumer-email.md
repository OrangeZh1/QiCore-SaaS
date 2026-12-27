# 消费者邮箱绑定

邮箱绑定属于消费者账号，由当前站点、应用和用户共同限定。它使用现有的 `ConsumerExternalIdentity` 和 Redis，不增加数据表。详细资料中的联系邮箱与已验证邮箱分开。绑定不会启用邮箱登录或密码找回。

## 服务端配置

默认关闭。将以下变量提供给 API 进程，更新进程配置后重新加载。只在服务端配置，不把账号密码写入客户端或源码。

| 变量 | 用途 |
| --- | --- |
| `EMAIL_AUTH_SEND_ENABLED` | 仅 `true` 允许发送 |
| `QICORE_SMTP_HOST` | SMTP 主机名 |
| `QICORE_SMTP_PORT` | 默认 465，使用隐式 TLS。其他端口要求 STARTTLS |
| `QICORE_SMTP_FROM` | 发件邮箱 |
| `QICORE_SMTP_USER` | 邮件服务账号 |
| `QICORE_SMTP_PASSWORD` | 邮件服务的授权凭据 |

邮件由服务端的 [Nodemailer SMTP 传输](https://nodemailer.com/smtp)发送。缺少配置或未启用时，仍可读取已绑定状态。界面应区分“未配置”和“未绑定”。配置完整只表示可以尝试投递，最终以收件人收到并验证为准。

## 客户端接入

所有路径相对 `/api/v1/apps/{applicationKey}/`，均使用当前消费者的 Bearer 会话，返回值在 `data` 中。

| 接口 | 请求与结果 |
| --- | --- |
| `GET email` | 读取 `email` 和 `enabled`。未绑定时邮箱为空值 |
| `POST email/send` | 提交 `email` 和新的 UUID `requestId`。成功返回 `accepted` 与 `retryAfterSeconds`。同一次请求网络重试沿用原编号 |
| `PUT email` | 提交 `email`、六位字符串 `code`，已设置密码的账号还要提交当前 `password`。验证成功后返回 `bound` 和 `email` |

验证码有效期 10 分钟，最多校验 5 次，发送冷却 60 秒。换绑需要验证新邮箱。不可用的验证码或密码返回 400，已绑定到其他账号或请求冲突返回 409，请求过于频繁返回 429，通道未开启或发送未确认返回 503。提交结果未确认时，先重新读取绑定状态。切换账号或站点后不沿用旧验证码。
