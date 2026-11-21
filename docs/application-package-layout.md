# 历史原生包布局

源码部署的操作和受信组件目录见[源码部署与组件](source-deployment.md)。以下说明适用于已发行的受管原生包。

本规范明确应用安装进入 QiCore 后的目录、文件及生命周期契约。沿用现有 `qicore-application-v1` 描述、`qilicense-full-release-v1` 完整包、发行签名、`current.json` 和健康回执，不重命名已有组件目录，不改写历史签名字节。

开发源码分别维护在 QiCore 和独立应用工程；工作目录见[快速开始](https://docs.mcent.cn/qicore-saas/quick-start)。本规范中的程序版本目录是实例安装位置，不是开发工程中的 `apps` 或源码副本。

后台订单页可在受信服务端 `definition` 声明 `afterSalesPage`，值为本应用已在 `web.admin.routes` 声明的订单页路径，表示该页已通过公开 SDK 的 `TenantAfterSales` 组件提供 `tab=after-sales` 页签。宿主装配时核验路径属于本应用，且其分组为 `transactions`、权限为 `orders.read`，再为该路由生成 `afterSales: true` 导航元数据。租户入口继续按应用状态与当前账号权限过滤，只对可访问路由合并售后导航，并将旧 `/tenant/after-sales` 链接转入该页签。未声明的应用、零应用站点和没有应用订单页权限的账号继续访问公共售后页；声明不增加任何读写权限。共享组件保留原售后 API、金额口径与审核逻辑，应用订单与业务退款继续由应用维护。

订单页签通过 `useRouteTab` 保存 URL 状态，通过 `usePageLeaveGuard` 同时保护切页与历史导航；退款提交期间阻止离页，未保存原因或金额沿用共享放弃修改对话框。应用包的严格 `web.admin.routes` 描述不增加字段。框架 0.1.2 已允许受信服务端 definition 扩展能力，因而可先装配新应用并保留原售后入口，再升级框架启用合并导航；不跳过描述符、依赖或权限校验。

## 实例中的三类位置

根目录分别由 `nativeConfig.root`、`stateRoot`、`dataRoot` 配置。以下为现有安装器的逻辑结构，三个根可以配置在不同绝对路径；代码版本根与组件状态根须满足现有同文件系统切换要求。

```text
代码根/
├─ <框架 packageKey>/
│  ├─ current.json
│  └─ releases/<发行清单 SHA256>/...
└─ <应用 packageKey>/
   ├─ current.json
   └─ releases/<发行清单 SHA256>/...

状态根/<应用 packageKey>/
├─ active.json                  健康提交回执，含 current/previous
├─ application.json             持久应用身份
├─ application-<摘要>.json      对应发行版的描述
├─ release-<摘要>.json          可信发行记录
├─ managed.json                受控版本清单
└─ tasks.json                   安装、修复、卸载及恢复任务

持久数据根/                     由框架管理的运行数据和文件
```

应用包标识 `packageKey` 是安装、授权及版本定位的稳定身份；`application.json.key` 是租户绑定和业务作用域的应用身份。两者必须持久对应，不能因为改应用名称、卸载或重装而换绑。

`current.json` 仅表示选中的程序版本，不能代替 `active.json` 中健康检查通过且已持久提交的回执。正常收尾后保留当前版本和一个已验证前版本。候选版本、修复原文件、卸载归档及备份有任务/恢复引用时保留，引用未解除不能为满足数量规则直接删除。

数据库、上传、日志、实例密钥、授权状态、备份及恢复证据不放进版本替换目录。授权状态、备份和备份密钥继续使用现有独立配置路径。业务文件由框架存储契约按 `tenantId/applicationKey/userId` 管理；安装包不包含实例数据。

## 应用完整包的固定结构

```text
应用包根/
├─ application.json
├─ release-manifest.json
├─ entry.mjs                         新应用推荐服务端入口
├─ migrations/
│  └─ YYYYMMDDHHmmss_name.sql
└─ web/
   ├─ admin/
   │  ├─ server/index.mjs             后台 SSR 入口
   │  └─ public/                     后台公开资源
   ├─ h5/
   │  ├─ index.html
   │  ├─ h5-routes.json
   │  └─ ...                         H5 资源
   └─ mini-program/
      ├─ mini-program-template.json
      └─ ...                         无实例身份的小程序模板
```

- 必须提供 `application.json` 及清单声明的 JavaScript 服务端入口。新模板使用 `entry.mjs`；已有合法的 `server/main.mjs` 等已签名入口继续支持，不为了目录统一重写旧包。
- 后台、H5、小程序分别可选；没有提供的端不声明。声明后台必须在完整文件清单中包含其 SSR 入口；声明 H5 必须包含 `index.html` 和 `h5-routes.json`；声明小程序必须包含模板清单。
- 前端路径固定由描述校验器约束。服务端程序、小程序模板和私有数据不能冒充后台或 H5 公开资源。
- 迁移文件必须位于 `migrations/<迁移 id>.sql`，与清单中的顺序、摘要对应；保留不可变历史，仅按既有安全规则自动执行增量 DDL。
- 每个实际文件都要被发行清单覆盖并验证大小与 SHA256；缺文件、额外文件、路径跳转、符号链接及重复路径继续拒绝。仅有完整的文件清单也不能代替声明入口完整性检查。
- 安装包可以带必要的生产运行依赖，但不能混入框架实现、开发依赖、测试、缓存、源码映射、`.env`、上传、密钥或安装回执。

## 工作目录到安装包的转换

| 独立应用工作目录 | 构建后的包内位置 |
| --- | --- |
| `apps/api/src` | 受控 JavaScript 入口及明确声明的业务运行文件 |
| `apps/api/prisma/migrations` | `migrations/` |
| `apps/admin` | `web/admin/server`、`web/admin/public` |
| `apps/miniapp` | 按需分别生成 `web/h5` 和 `web/mini-program` |
| 根目录应用声明及前端声明 | 包内完整 `application.json` |
| 实际产物扫描 | `release-manifest.json` 的文件清单 |

应用自行编译；框架常规构建不读取应用源码。开发工作区的源码路径和临时输出不写进正式发行包。测试构建使用系统临时目录，正式候选包按指定制品保留策略保存。

## 同一校验用于打包与安装

公开入口位于 `@qicore/application-sdk/contracts`：

```js
const release = nativeArchiveManifestSchema.parse(manifest);
const app = applicationDescriptorSchema.parse(descriptor);
assertApplicationReleaseLayout(app, release);
```

校验按以下阶段执行：

1. 应用打包器完成真实文件清单后、生成 ZIP 前，核对描述身份及各声明端的必需文件。
2. 框架安装/修复执行器完成下载、验签和解包后，核对同一布局；不完整的包在停服、备份或迁移之前被拒绝。
3. 应用更新在兼容检查阶段核对目标版本布局，继续保留原有迁移历史和依赖检查。
4. 稳定宿主在启动子进程前再次核对已选应用版本，防止恢复或重启时绕过检查。

布局缺项返回 `APPLICATION_LAYOUT_INCOMPLETE`，界面提示联系应用提供方补齐完整包。描述与签名清单的组件身份或版本不一致返回 `APPLICATION_DESCRIPTOR_MISMATCH`。布局校验不执行应用入口，不加载业务 SDK，不连接数据库。

## 新应用包模板

SDK 提供[最小服务端应用包模板](../packages/application-sdk/templates/application-package/README.md)，包含描述和 `createApplication(serverSdk)` 入口。安装 SDK 后可从 `@qicore/application-sdk/templates/application-package/*` 定位。示例未注册、未授权、未签名，没有业务数据，也不会成为框架默认应用。

有业务页面后再声明相应 `web` 端；有持久任务后声明 `pendingTasks`。服务端借用宿主数据库与绑定应用的存储，通过 `connect/initialize/tick/admin/consumer/health/close` 接入生命周期，不能另建一套框架或关闭宿主共享数据库。

## 安全与验收范围

### 同一请求内的后台渲染上下文（2026-10-28）

宿主按实时身份和租户应用绑定选中后台 SSR 入口后，可在传给该渲染器的 Node 请求对象上附加 `qicore.console-render-context.v1` Symbol 上下文。公开 SDK 的 `useApi` 只为同一请求、应用、页面和租户复用 `/admin/auth/me` 与带明确租户参数的 `/admin/tenant-entry` 结果；返回副本，渲染结束或失败后立即移除上下文。业务数据接口、写操作和后续 HTTP 请求仍独立鉴权，不形成会话或权限缓存。HTTP Header、Cookie 和浏览器状态不能提供这一上下文。

新旧宿主与 SDK 可独立升级：没有匹配上下文时按原流程读取。开发环境的独立进程反代不跨 HTTP 传递上下文，继续在目标进程验证身份；公共品牌读取可在各自 SSR 请求内提前执行，并合并同一次进行中的读取，首个 HTML 仍等待最终标题与 favicon。

此规范适用于受信应用代码，不提供不可信第三方插件沙箱。安装签名、完整文件校验、作用域鉴权、事务、维护排空、健康提交和恢复机制仍分别执行。

按应用的实际运行包验证目录、入口、迁移和资源。受管发行由对应产品的交付流程验证签名、升级、恢复和客户运行环境。
