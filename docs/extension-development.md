# 应用与插件独立开发

## 自管商品目录

应用需要公共钱包但自管商品时，可在受信的应用定义中同时声明 `payments: true` 和 `builtInRecharge: false`。省略后者沿用原有内置充值行为。该声明由开发者维护，租户不能在后台误开充值。关闭后保留历史订单、流水和退款，禁止内置充值配置与新充值订单。已有钱包沿用原设置，未启用时由具备权益读写权限的租户管理员在用户钱包中明确启用。

应用运行时可以提供 `publicCatalog({tenantId, applicationKey})`，对应只读 `GET /api/v1/public/client/application-catalog?tenantId=…&applicationKey=…`。框架在调用前后检查授权和站点绑定，未提供方法时返回 404。方法仅接收已选的站点和应用标识，不传递请求对象、消费者会话或任意查询参数。应用只返回公开上架的展示数据，管理草稿、角色、支付能力、成本和用户信息不得进入公开目录。下单仍须独立认证并由服务端核价。

QiCore 维护公共宿主和公开 SDK；开发者维护独立的应用或插件工程。增加业务页面、API、模型、迁移及定时任务，经以下契约装配，不编辑 QiCore 注册表、主入口、基础 schema 或控制台菜单源码。新的公共基础能力由 QiCore 统一演进，不为具体业务维护框架分支。

## SDK 交付与安装

研发方执行 `pnpm package:sdk <专用输出目录>`，得到 `sdk-kit.json`、两个带版本号的 npm TGZ 和独立 `install.mjs`。制品是公开 SDK 和 Console UI，不包含框架服务端实现、实例数据或开发依赖。此命令只生成本地开发交付，不发布 npm 或线上产品。

应用根 `package.json` 声明精确的 `qicore.sdk` 版本，依赖指向项目忽略目录 `.local/qicore-sdk/<包名>-<版本>.tgz`。后台和客户端工作区使用对应相对路径。客户从研发方取得相同版本的 SDK kit 后：

```powershell
node <SDK-kit>/install.mjs <应用目录>
pnpm install --frozen-lockfile
pnpm typecheck
```

安装器先检查两个档案的版本、大小及 SHA256，全部通过后才写入应用目录。锁文件继续锁定 npm TGZ 的内容完整性。SDK 更新须显式更换版本和 kit，并重新生成、提交应用锁文件；不要手改已发布同版本档案。开发依赖归应用所有，可保留本地 SDK 档案；临时验收副本和中间包按任务生命周期清理。SDK kit 的传输来源仍须可信，哈希本身不替代来源认证。

## 官方宿主与独立目录

应用 `pnpm dev` 调用已安装 SDK 的 `qicore dev`，不推断相邻目录。通过 `QICORE_DEV_HOST` 或 `pnpm dev --host <官方QiCore宿主目录>` 选择未二开的官方宿主；`--state` 和 `--port` 可选择独立开发状态及端口。

```powershell
pnpm dev --host /path/to/QiCore-SaaS --state .local/my-app-dev --port 4300
pnpm dev:stop --host /path/to/QiCore-SaaS --state .local/my-app-dev
```

SDK CLI 默认 `--sdk-mode installed`：应用前端、客户端和服务端构建使用其自己安装的 SDK/Console UI，位置不要求与宿主相邻。官方宿主负责公共 API、身份、数据库及代理；使用宿主源码作本地开发运行环境不要求修改或维护其分支。

QiCore 自身联合开发仍可运行 `pnpm dev --app <应用目录>`，默认 `--sdk-mode source`，继续支持公共 SDK 源码热更新。两种模式明确区分；安装模式不会把宿主当前 SDK 源码当作应用已锁定的依赖。

## 服务端公共接口

业务服务经 `@qicore/application-sdk/server` 引用公共能力。构建时将该 specifier 外置，并用 `@qicore/application-sdk/package-tools` 的 `applicationEntry(commonJsBundle)` 生成受信入口。宿主通过 `createApplication(serverSdk)` 注入同一个 `serverSdk.api`，避免复制授权 WeakMap、钱包、错误类和共享事务客户端。应用自有生产依赖由包内 Node 解析，不需要添加宿主依赖白名单；缺失依赖不能静默借用相邻工程。宿主共享依赖仍保持同一实例。默认入口位于包根，嵌套入口可通过 `applicationEntry(bundle,{packageRoot:".."})` 声明相对包根。旧 v1 模块映射仍兼容，应用源码不得再引用 `@qicore/server/core/...` 等内部路径。

公共接口按兼容性维护；可选能力必须检测是否存在。应用包的框架版本兼容范围必须来自实际验收。模块 API 兼容不等于 Prisma 适配兼容：当前应用模型契约仍明确锁定 Prisma 6.19.3。数据库模型和物理表使用自己的命名空间，历史迁移不可修改。

## 插件接入

公开 SDK 提供 `templates/plugin-package`；完整说明见其 README。插件使用 `qicore-plugin-v1`，通过 `applicationKey` 指定所属业务应用；`*` 表示框架插件。插件不进入租户当前应用目录、不占应用坑位，也不能覆盖所属应用或宿主的处理器。后台权限、API、页面及生命周期在统一装配点自动接入。 `definition.permissionLabels` 可提供权限名称，宿主自动加入现有角色编辑器；未提供时使用扩展名和权限标识。命名空间及所属应用是持久身份，卸载或退出开发目录后仍保留归属，其他包不能接管历史角色权限。

插件可声明自己的数据库模型、迁移、待完成任务和后台 SSR 页面；声明的后台 API 由宿主执行当前会话、应用绑定、权限及插件权益检查。客户端接口继续使用完整的 `tenantId/applicationKey/userId`。停用或撤销插件权益后，新增 API 请求和菜单入口被阻止；任务接收 `tick(false)`，停止发起新业务，仍须安全处理既有回执、补偿与恢复义务。卸载继续保留数据并检查恢复引用。

框架插件在每个当前应用数据域分别创建运行实例，零应用时使用宿主 `system` 域。应用插件发行材料必须绑定正确的父应用及依赖版本；错误所属关系在迁移前拒绝。插件安装、修复与更新仍需要原有授权、可信发行材料、完整文件清单、备份、健康提交及恢复流程。第三方插件没有获得额外普通发行例外。

客户端页面和自定义 Vue 组件通过应用自己的构建输入组合。小程序与 H5 不在运行中导入任意插件脚本。公共装修目前提供标准组件与应用数据来源；超出其渲染协议的业务界面放在应用/插件自己的页面中，不能通过修改宿主组件分支接入。扩展代码为受信服务端代码，本契约不提供安全沙箱。
