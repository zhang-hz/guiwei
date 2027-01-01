/**
 * 代码文档目标清单：`generate.mjs` 与 `comment-coverage.mjs` 共用的唯一来源。
 *
 * 一个目标对应一个包的文档入口：TypeDoc 以「入口集合 = 单项目」转换，生成
 * `docs/reference/<key>/index.md` 作为 VitePress 侧栏着陆页，成员页按类型或模块分目录。
 *
 * 字段：
 * - `entry`：默认入口（覆盖率模块头检查与单入口目标使用）；
 * - `entries`：多入口目标（如 CLI 的命令模块）逐个列出，缺省为 `[entry]`；
 * - `headerCheck`：入口模块头检查方式。库包入口用 `packageDocumentation`（要求 `@packageDocumentation`）；
 *   应用/命令入口没有公开导出面，用 `sourceDoc`（要求入口源码顶部 JSDoc 含「职责」与「权威文档」）。
 * - `intentionallyNotExported`：该目标中「被引用但有意不进入代码参考」的符号（`文件:符号名`），
 *   用于消解 TypeDoc 的「referenced but not documented」告警；只登记确实被该目标引用的符号。
 * - `disableLinkValidation`：暂停该目标的 `{@link}` 链接校验。用于注释大量引用 TypeScript 内建
 *   （如 `{@link Error}`）或 `import()` 表达式、而 TypeDoc 0.28 无法解析的目标；其余目标仍开启校验。
 *
 * 新增包时在此登记入口与标题，并同步 `docs/.vitepress/config.mts` 的侧栏链接。
 */
export const DOC_TARGETS = [
  {
    key: 'shared',
    title: '共享契约',
    entry: 'packages/shared/src/index.ts',
    // openapi-typescript 生成的 paths/components 被 dto/index.ts 的 ApiPaths/ApiSchemas 引用，
    // 属机器生成的契约细节，不作为代码参考的公开导出面展示。
    intentionallyNotExported: [
      'src/dto/generated/schema.ts:paths',
      'src/dto/generated/schema.ts:components',
    ],
  },
  {
    key: 'backend',
    title: '服务端实现',
    entry: 'packages/backend/src/index.ts',
    // 后端 service 的公开签名会引用模块内部 row/端口类型；这些类型不是包导出面，
    // 按「被引用但有意不收录」登记，避免 TypeDoc 的 referenced-but-not-documented 校验告警。
    intentionallyNotExported: [
      'src/modules/authFamily/types.ts:FamilyMemberRow',
      'src/modules/items/item-core.ts:PhotoAssetPort',
      'src/modules/items/item-core.ts:ItemRiskFilterPort',
      'src/modules/catalog/types.ts:CatalogSpec',
      'src/modules/items/repository.ts:Queryable',
      'src/modules/notify/notification-service.ts:NotifyCursor',
      'src/modules/notify/repository.ts:JobTargetProjectionRow',
      'src/modules/spaces/domain.ts:MigrationImpact',
      'src/modules/search/repository.ts:SearchSuggestion',
      'src/modules/media/image-sniff.ts:DetectedImageFormat',
      'src/modules/authFamily/repository-common.ts:Queryable',
      'src/modules/authFamily/types.ts:ChallengeRow',
      'src/modules/authFamily/auth-core.ts:RelyingParty',
      'src/modules/authFamily/auth-pair.ts:PairPollOutcome',
      'src/modules/authFamily/auth-throttle.ts:AuthThrottleOptions',
      'src/modules/authFamily/repository-throttle.ts:ThrottleScope',
      'src/modules/spaces/container-repository.ts:ContainerListRow',
      'src/modules/spaces/repository.ts:CabinetRow',
      'src/modules/spaces/repository.ts:CellRow',
      'src/modules/admin/inventory-risk.ts:CreateAdminInventorySummaryPortOptions',
      'src/modules/media/repository.ts:MediaAuditInput',
      'src/modules/media/repository.ts:FileRowRaw',
      'src/modules/ai/provider.ts:HarnessAiProviderOptions',
      'src/modules/authFamily/auth-security.ts:IdentityVerification',
      'src/modules/authFamily/auth-ops-recovery.ts:IssueOpsRecoveryGrantInput',
      'src/modules/items/item-model-binding.ts:BindItemModelInput',
      'src/modules/items/item-model-binding.ts:ClearItemModelInput',
      'src/modules/clay/generation-support.ts:FailClayJobOptions',
      'src/modules/clay/authoring/ports.ts:ClayCompileIssue',
      'src/modules/clay/authoring/ports.ts:ClayEvaluationConclusion',
      'src/modules/clay/authoring/ports.ts:ClayEvaluationDimensions',
      'src/modules/clay/authoring/ports.ts:ClayEvaluationSuggestions',
      'src/modules/clay/authoring/ports.ts:ClayEvaluationEvidence',
      'src/modules/clay/authoring/ports.ts:ClayEvaluationPort',
      'src/modules/clay/authoring/ports.ts:ClayEvaluationRequest',
      'src/modules/clay/authoring/ports.ts:ClayEvaluationResult',
      'src/modules/clay/authoring/ports.ts:ClayRenderImage',
      'src/modules/clay/authoring/ports.ts:ClayRenderPurpose',
      'src/modules/clay/authoring/run-types.ts:ClayAuthorModelPort',
      'src/modules/clay/clay-render-protocol.ts:ClayIrLike',
      'src/modules/clay/clay-render-protocol.ts:ClayRenderHealth',
      'src/modules/clay/clay-render-protocol.ts:ClayRenderImage',
      'src/modules/clay/clay-render-protocol.ts:ClayRenderReceipt',
      'src/modules/clay/clay-render-protocol.ts:ClayRenderVersionInfo',
      // AI 模型建议的请求内模型索引复用目录查询投影；查询参数是仓储内部形状，不进入包导出面。
      'src/modules/clay/model-library/catalog-read-repository.ts:CatalogSqlQuery',
      'src/modules/clay/authoring/ports.ts:ClayCompilePort',
      'src/modules/clay/render-client.ts:FetchLike',
      // 标签域的公开 service 签名引用模块内部 row/游标/几何输入类型；它们不是包导出面，
      // 与 items/spaces 的同口径登记一致，避免 referenced-but-not-documented 告警。
      'src/modules/labels/entity-list.ts:LabelEntityListQuery',
      'src/modules/labels/entity-list.ts:LabelSummaryQuery',
      'src/modules/labels/fields.ts:LabelSlotGeometry',
      'src/modules/labels/fields.ts:LabelFieldsBuildOptions',
      'src/modules/labels/issue.ts:LabelIssueSource',
      'src/modules/labels/pagination.ts:LabelCursor',
      'src/modules/labels/render-key.ts:LabelBatchKeyInput',
      'src/modules/labels/render-key.ts:LabelPreviewKeyInput',
      'src/modules/labels/render-key.ts:LabelRenderKeyInput',
      'src/modules/labels/state.ts:LabelStateInput',
      'src/modules/labels/template-repository.ts:TemplateRow',
    ],
    // 后端注释大量使用 `{@link import('./errors.js').XxxError}` 表达式链接与 TS 内建 `{@link Error}`，
    // 并存在跨包（shared 常量/backend 常量）resolved-but-not-included 链接；TypeDoc 0.28 无法全部解析。
    // 同 harness/cli/api，仅对该目标暂停链接校验（不全局关闭）；恢复条件见 docs/progress/docs-pipeline.md §9.3。
    disableLinkValidation: true,
  },
  {
    key: 'harness',
    title: 'AI Harness',
    entry: 'packages/harness/src/index.ts',
    // Harness 注释用 `{@link Error}`/`{@link import('./errors.js').ProviderError}` 表达失败语义；
    // TypeDoc 0.28 无法解析 TS 内建与 import() 表达式链接，逐条改造业务注释不在文档任务范围，
    // 因此该目标暂停链接校验（只读导出覆盖率、模块头等其余门禁不变）。
    disableLinkValidation: true,
  },
  {
    key: 'api',
    title: 'API 应用',
    entry: 'apps/api/src/server.ts',
    // API 外壳由组合根 + 插件 + 路由模块组成，入口本身无公开导出；按模块列出后
    // 文档可覆盖插件与路由边界（与 CLI 同属「应用入口」多入口目标）。
    entries: [
      'apps/api/src/server.ts',
      'apps/api/src/app.ts',
      'apps/api/src/deps.ts',
      'apps/api/src/plugins/errors.ts',
      'apps/api/src/plugins/etag.ts',
      'apps/api/src/plugins/idempotency.ts',
      'apps/api/src/plugins/pagination.ts',
      'apps/api/src/plugins/rate-limit.ts',
      'apps/api/src/plugins/request-context.ts',
      'apps/api/src/plugins/session.ts',
      'apps/api/src/plugins/sse.ts',
      'apps/api/src/plugins/validation.ts',
      'apps/api/src/routes/auth-family.ts',
      'apps/api/src/routes/health.ts',
      'apps/api/src/routes/index.ts',
      'apps/api/src/routes/jobs.ts',
    ],
    headerCheck: 'sourceDoc',
    // 健康检查的就绪结果类型是路由模块内部结构，不作为 API 公开导出面展示。
    intentionallyNotExported: ['src/routes/health.ts:ReadinessResult'],
    // 插件/路由注释引用 `@guiwei/backend` 与 `@guiwei/shared` 的符号；单目标项目不收录被依赖包符号，
    // 跨包 `{@link}` 无法解析，同 harness/cli 暂停该目标的链接校验。
    disableLinkValidation: true,
  },
  {
    key: 'cli',
    title: '离线运维 CLI',
    entry: 'apps/cli/src/main.ts',
    entries: [
      'apps/cli/src/main.ts',
      'apps/cli/src/context.ts',
      'apps/cli/src/output.ts',
      'apps/cli/src/commands/migrate.ts',
      'apps/cli/src/commands/seed.ts',
      'apps/cli/src/commands/status.ts',
    ],
    headerCheck: 'sourceDoc',
    // CLI 注释用 `{@link ConfigError}` 等被依赖包符号；每个目标独立 TypeDoc 项目不收录
    // `@guiwei/backend` 的符号，跨包链接无法解析。与 harness 同理暂停链接校验，保留覆盖率/模块头门禁。
    disableLinkValidation: true,
  },
]
