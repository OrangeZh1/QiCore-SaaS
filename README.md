<p align="center">
  <img src="apps/admin/public/brand/qicore.png" alt="QiCore-SaaS" width="88">
</p>
<h1 align="center">QiCore-SaaS</h1>
<p align="center"><strong>可独立部署的多租户应用开发框架</strong></p>
<p align="center">
  <a href="https://docs.mcent.cn/qicore-saas/quick-start">快速开始</a> ·
  <a href="https://docs.mcent.cn/qicore-saas/introduction">开发文档</a> ·
  <a href="https://docs.mcent.cn/qicore-saas/development-skill">开发 Skill</a> ·
  <a href="LICENSE">MIT 许可证</a>
</p>

QiCore-SaaS 由启承服务维护。平台可以安装多个独立应用，每个租户可以选择一个当前应用。框架集中提供平台后台、租户后台和公共客户端，应用通过公开 SDK 接入，自行维护业务代码、数据模型和迁移。

框架采用 NestJS、Prisma、Nuxt、Vue 和 uni-app。开源版支持从空数据库直接初始化，无需商业激活。默认启动纯框架，应用和插件按需装配。

## 核心能力

| 能力 | 框架提供的基础设施 |
| --- | --- |
| 平台与租户管理 | 平台和租户控制台、账号登录、角色权限、站点选择与应用绑定 |
| 客户端与运营 | H5、小程序公共页面、可视化装修、内容、会员、钱包和支付渠道配置 |
| 应用与插件 | SDK kit、本地联调、受信组件装配、应用专属权限、模型和迁移 |
| 多租户隔离 | 服务端验证当前租户和应用，消费者数据按 `tenantId / applicationKey / userId` 限定范围 |

## 快速开始

准备 **Node.js 24、pnpm 11.25.0、MySQL 8 和 Redis**。确保 `mysqld`、`mysql`、`mysqladmin`、`redis-server`、`redis-cli` 位于 `PATH`。

从 [GitHub](https://github.com/OrangeZh1/QiCore-SaaS) 或 [Gitee](https://gitee.com/Orangzh1/QiCore-SaaS) 选择一个仓库克隆。

```sh
git clone https://github.com/OrangeZh1/QiCore-SaaS.git
# 使用 Gitee 时，将上一条替换为
# git clone https://gitee.com/Orangzh1/QiCore-SaaS.git
cd QiCore-SaaS
pnpm install --frozen-lockfile
pnpm dev
```

打开 [本机管理后台](http://127.0.0.1:3500/admin/login)。首位管理员凭据保存在 `.local/development/admin/admin-bootstrap.json`。开发工作区使用独立数据库和状态。运行 `pnpm dev:stop` 停止服务。

## 源码部署

在 Linux x64 上为实例准备独立的空 MySQL 数据库、Redis 和持久目录。复制 `.env.example` 为 `.env`，配置数据库、Redis、后台来源 `ADMIN_ORIGIN` 和持久路径。

```sh
pnpm install --frozen-lockfile
pnpm db:generate
pnpm build
pnpm db:migrate
pnpm start
```

首位平台管理员凭据位于 `ADMIN_STATE_PATH/admin-bootstrap.json`。API 和后台默认监听回环地址，生产后台通过 HTTPS 反向代理访问。环境变量、受信组件和升级要求见[源码部署与组件](docs/source-deployment.md)。

## 应用与插件开发

独立应用可用匹配的 SDK kit 锁定依赖。从宿主源码根目录运行 `pnpm package:sdk <空输出目录>` 生成 SDK kit。联调时可以为纯框架和带应用的工作区分别指定端口与状态目录。

```sh
pnpm dev --port 3800 --state .local/with-app --app /path/to/application
```

联调入口为 `http://127.0.0.1:3800/admin/login`，使用 `pnpm dev:stop .local/with-app` 停止。接入入口、权限和打包规范见[应用开发与 SDK](https://docs.mcent.cn/qicore-saas/application-development)及[插件开发](https://docs.mcent.cn/qicore-saas/plugin-development)。

## 项目结构

| 目录 | 职责 |
| --- | --- |
| [`apps/api`](apps/api) | NestJS 服务端、认证与授权、租户数据、资产及应用装配 |
| [`apps/admin`](apps/admin) | Nuxt 平台后台和租户后台 |
| [`apps/client`](apps/client) | uni-app 公共客户端 |
| [`packages/application-sdk`](packages/application-sdk) | 应用契约、客户端资源和应用及插件模板 |
| [`packages/qisvc-console-ui`](packages/qisvc-console-ui) | 共享后台 UI 组件 |

## 验证与贡献

首次构建前执行 `pnpm db:generate`。常规检查为 `pnpm typecheck`、`pnpm build` 和 `pnpm test`。`pnpm test:source-start` 用于源码首装验收，数据库及 SSR 回归使用 `pnpm test:database` 在隔离环境执行。历史升级检查所需的校验基线见[开发验证](https://docs.mcent.cn/qicore-saas/verification)。提交代码前请阅读[贡献指南](CONTRIBUTING.md)。

## 许可证

项目自有源码和文档采用 [MIT 许可证](LICENSE)。随附的第三方代码、字体和素材保留各自的版权与许可，详见[第三方声明](THIRD_PARTY_NOTICES.md)。
