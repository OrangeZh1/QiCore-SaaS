# QiCore-SaaS

QiCore-SaaS 是面向多租户的开源应用开发框架。平台可以安装多个独立应用，每个租户可以选择一个当前应用。框架提供平台及租户控制台、公共客户端、身份与角色权限、装修、会员、资产、存储和渠道配置。

框架采用 NestJS、Prisma、Nuxt、Vue 和 uni-app。应用独立维护业务代码、模型和迁移，通过 SDK 接入。纯框架默认零应用。

- [开发文档](https://docs.mcent.cn/qicore-saas/introduction)
- [应用开发和 SDK](https://docs.mcent.cn/qicore-saas/application-development)
- [开发 Skill](https://docs.mcent.cn/qicore-saas/development-skill)
- [MIT 许可证](LICENSE)

## 本机开发

准备 Node.js 24、pnpm 11.25.0、MySQL 8 和 Redis。确认 `mysqld`、`mysql`、`mysqladmin`、`redis-server`、`redis-cli` 在 `PATH` 中。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 [http://127.0.0.1:3500/admin/login](http://127.0.0.1:3500/admin/login)。首次登录凭据保存在 `.local/development/admin/admin-bootstrap.json`，每个开发工作区使用独立数据库和状态。运行 `pnpm dev:stop` 停止默认工作区。

联调独立应用时，执行 `pnpm dev --port 3800 --state .local/with-app --app /path/to/application`，并用 `pnpm dev:stop .local/with-app` 停止同一工作区。通过 `pnpm package:sdk <空输出目录>` 制作供应用工程锁定的 SDK kit。

## 源码部署

开源版可直接运行，首装和运行无需连接 QiLicense。后台保持账号登录、角色权限、CSRF 校验、租户绑定和消费者数据隔离。

在 Linux x64 上为该实例准备空 MySQL 库、独立 Redis 和受限持久目录。复制 `.env.example` 为 `.env`，配置数据库、Redis、对外后台来源 `ADMIN_ORIGIN`、后台端口以及持久路径。通过 HTTPS 反向代理访问后台。

```sh
pnpm install --frozen-lockfile
pnpm db:generate
pnpm build
pnpm db:migrate
pnpm start
```

首次启动生成平台管理员，凭据文件位于 `ADMIN_STATE_PATH/admin-bootstrap.json`。API 和后台默认监听回环地址。运维人员通过源码升级并执行版本对应的迁移；小程序由开发者使用微信开发者工具上传。

应用和插件可以从受信的本地构建产物装配。部署文件格式、完整性约束及迁移操作见[源码部署与组件](docs/source-deployment.md)。

## 验证

`pnpm typecheck`、`pnpm build` 和 `pnpm test` 验证框架及 SDK。数据库和 SSR 回归通过 `pnpm test:database` 在独立的 MySQL、Redis 和应用状态中运行。历史升级检查需要维护者提供其明确版本的校验基线。

自有代码和文档采用 MIT。随项目分发的第三方代码、字体、图标和素材保留原版权与许可，见[第三方声明](THIRD_PARTY_NOTICES.md)。
