# 应用私有文件与清理契约

公共存储只管理文件元数据、身份范围、存储服务商、到期和删除重试，不查询应用业务表。可信应用装配器为每个应用提供 `storage.forApplication(applicationKey)` 的受限接口；应用拿到的接口已绑定自己的 key，不能通过会话参数改用其他应用。

## 身份与生命周期

`StorageObject` 记录 `tenantId/applicationKey/userId`。新文件的对象键也包含这三层摘要，读取、删除及输出存储目标均校验完整范围。`applicationKey` 为空仅用于已有未认领记录，不是默认应用。无元数据的磁盘绝对路径不再作为有效公共存储引用；旧混合库和旧路径需要单独的数据迁移。

| retention | 含义 | 自动清理 |
| --- | --- | --- |
| `expiry` | 应用明确交给框架按到期时间处理的文件 | 到期后由框架清理，失败按持久重试时间恢复 |
| `application` | 生命周期由应用业务规则管理，写入默认值 | 框架保留，应用在校验自身规则后调用 remove |
| `legacy` | 003 迁移前缺少归属与清理声明的记录 | 保留，禁止猜测用途或直接自动删除 |

应用停用、卸载或授权过期不会把 `application` 文件改成自动清理，也不会把旧记录归给另一个应用。显式调用 `remove` 表示已经批准删除，此后记录进入可重试清理；重复读取/删除校验同一对象的持久状态。已过期的受保护文件仍禁止消费者下载，保留实体文件不等于延长访问权益。

## 接口

```js
// storage 已由宿主按应用身份绑定；scope 包含 tenantId/userId。
const target = await storage.uploadTarget(scope, externalConsent)
const ref = await storage.put(target, scope, bytes, 'png', 'image/png', expiresAt,
  { retention: 'expiry' })
const data = await storage.get(ref, scope)
await storage.remove(ref, scope)
```

业务成品使用 `retention: 'application'`。公共 `sweep` 在数据库分页前过滤清理声明，不会因前 50 个文件都受应用保护而饿死其他过期文件。宿主启动后及每分钟运行清理，即使没有加载应用也能工作；维护和还原期间暂停，停机等待正在执行的清理完成。应用接口保留按本应用范围限定的 `sweep`，不授予清理其他应用的能力。

## 已有记录的认领

### 应用显式延长留存（2026-10-22）

受信应用可调用 `storage.extendRetention(ref, scope, expiresAt)` 延长自己拥有的 `application` 对象访问期限。只接受有效未来日期，不能缩短已有期限；调用方使用自身业务的长期标记时，公共层不解释为特定应用规则。完整 `tenantId/applicationKey/userId` 校验继续生效。

该接口不会把 `expiry` 原图或 `legacy` 对象升级为长期文件，也不会复活 `deletedAt`、删除重试或已进入 `expiry` 删除流程的对象。条件更新与删除状态互斥；重复调用保持幂等。认领旧对象仍须先完成下述 `claimLegacy` 流程。

003 只添加列和索引，不改写旧记录或历史迁移。应用根据自己的业务记录，把精确文件引用交给 `claimLegacy(ref, scope, retention)`。公共层按租户锁、对象元数据和唯一应用绑定核验后，才为尚未认领的对象记录身份与清理方式。没有绑定、绑定不明确或已属于其他应用时拒绝；重复认领不降低已有保护。

框架不知道照片、作品、水印或下载权益。当前证件照只在自身初始化时分页读取原图/作品引用，将原图声明为 expiry、作品声明为 application；这项适配不改变收费、广告或生成规则。未被应用业务记录引用的旧对象继续保留，不静默清空。

应用代码属于受信服务端代码，仍与宿主共享事务数据库；这里的范围约束用于防止误用和请求串范围，不是运行不可信插件的安全沙箱。

## 验证

`apps/api/test/storage-lifecycle.test.mjs` 使用没有任何应用模型的真实 MySQL 和实际本地文件，覆盖无应用清理、55 个受保护文件后的分页、同租户同用户下的跨应用拒绝、删除重试、卸载后的保留、旧记录升级与精确认领。`framework-runtime.test.mjs` 还验证真实零应用 API 进程在启动时自动清理到期文件。

通过 `pnpm test:database` 执行；默认 API 测试在未配置独立数据库时会跳过数据库项，跳过不能作为本契约的完成证明。新数据库/当前独立框架使用003；原混合业务库转换不在本次迁移范围内。

## 2026-10-26 站点存储

受信应用通过 `storage.publicPolicy(siteId)` 或 `storage.publicPolicy({tenantId})` 读取本站当前策略，新应用必须显式提供站点。旧版已安装应用的无参调用暂时维持平台策略。`uploadTarget(scope, revisionId)` 按实际站点选择平台或独立存储，配置改变时仍拒绝旧版本请求。已存在输入的 `outputTarget` 继续返回原版本，切换配置时保留历史内容。

## 消费者对象的访问与大小

新消费者文件使用 `sites/siteId/applications/applicationKey/users/用户摘要/private/文件名`。存储服务从持久化对象键识别访问策略。OSS 和 COS 写入私有对象，服务端以临时签名读取。七牛只允许向已核验的私有桶写入消费者文件。若桶公开或状态无法核实，上传会返回 `STORAGE_PRIVATE_REQUIRED`，不会回退到本地。公共素材的资源域名和访问策略保持原样。

历史文件继续按原版本的访问策略读取和删除。本次修改不迁移旧对象，也不撤回既有公开链接。如历史消费者对象曾公开，需单独核对访问权限和缓存后安排迁移。应用上传和读取均按文件所在存储版本的 `maxFileMb` 限制大小，未设置上限的旧版本按 20 MiB 处理。
