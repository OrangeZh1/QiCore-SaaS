---
name: qicore-saas-development
description: 为 QiCore-SaaS 开发公共框架能力、独立应用或插件时使用。适用于 SDK kit、应用装配、站点权限、消费者数据域、迁移及本机联调。单站 QiCore 工程使用自己的接入文档。
license: MIT
---

# QiCore-SaaS 开发

先检查当前工程的 `package.json`、锁文件和扩展描述，确认目标是 QiCore-SaaS 宿主、应用还是插件，并以当前版本的导出和契约为准。单站 QiCore 的入口与安装边界见[单站框架介绍](https://docs.mcent.cn/qicore/overview)。

## 选择接入位置

- 公共 API、身份、租户、资产和运行时装配在宿主 `apps/api`，控制台在 `apps/admin`，公共客户端与接入契约由 `packages/application-sdk` 提供。
- 应用自己的 API、模型、迁移、后台页和客户端页面留在应用工程。参考已安装 SDK 的 `templates/application-package`。外置 `@qicore/application-sdk/server`，由 `createApplication(serverSdk)` 使用当前运行的宿主服务。
- 插件从 `templates/plugin-package` 开始，声明明确的应用归属、独立命名空间和最少权限。处理 `tick(false)` 时保留必要的收尾和恢复操作。详见[插件开发](https://docs.mcent.cn/qicore-saas/plugin-development)。

## 守住宿主契约

- 按服务端验证的租户和当前应用分发页面与操作。消费者访问完整限定 `tenantId / applicationKey / userId`。`system` 仅供宿主公共页面和公共权限使用。
- 数据库模型及表名按扩展命名空间区分。保留已执行迁移，新增增量迁移。资产和退款用整数分，维护事务、幂等、原资金来源及审计。
- 后台复用宿主布局和权限。首个 HTML 返回对应页面标题和图标。保存、刷新、搜索及行操作分别跟踪自己的加载状态。

## 联调与交付

应用通过匹配的 SDK kit 固定依赖，再在应用侧通过 `qicore dev --host` 或相应项目脚本显式选择开发宿主。修改公共 SDK 源码时，从宿主用 `pnpm dev --app <应用目录>` 联调。为纯框架和带应用工作区分别指定端口、数据库和 `--state`。操作命令见[快速开始](https://docs.mcent.cn/qicore-saas/quick-start)和[应用开发与 SDK](https://docs.mcent.cn/qicore-saas/application-development)。

按实际改动检查权限拒绝、跨租户隔离、零应用和有效应用状态。迁移、支付或生命周期变更使用独立数据库与测试身份，覆盖失败和重试。报告实际执行的[开发验证](https://docs.mcent.cn/qicore-saas/verification)。生产操作与发布依据当前任务的明确授权执行。

开源版由 `pnpm start` 直接启动。使用受信本地组件时核对 `QICORE_SOURCE_CATALOG`、清单摘要、组件归属和迁移状态。商业发行的权限与回执校验参阅其对应的交付文档。操作入口见[开源版自托管](https://docs.mcent.cn/qicore-saas/quick-start#开源版自托管)。
