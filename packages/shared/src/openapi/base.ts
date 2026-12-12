/**
 * OpenAPI 基础注册项：公共组件、全量枚举字典与运行时健康端点。
 *
 * 职责：为文档提供与域无关的公共 schema（Problem、分页、容量、计量链、SSE、柜体结构）与枚举组件，
 * 并登记 `/healthz`、`/readyz`；域文件只追加自己的 schema 与端点。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §3.1、§6、§7.16；ADR-150。
 *
 * 约束：枚举组件与 `enums.ts` / `errors.ts` 同源，不得在本文件手写第二份取值；
 * 新增基础组件必须同时出现在 `packages/shared/src/index.ts` 的导出面。
 */
import type { z } from 'zod';

import * as enums from '../enums.js';
import { ErrorCode, WarningCode } from '../errors-zod.js';
import {
  CabinetDoors,
  CabinetMaterial,
  CabinetOptions,
  CabinetStructure,
  CabinetStructureRow,
  CabinetStructureSection,
} from '../schemas/cabinet-structure.js';
import {
  Capacity,
  CursorQuery,
  EmptyRequest,
  EmptyResponse,
  FieldError,
  Problem,
  SseDoneEvent,
  SseErrorEvent,
  SseProgressEvent,
  UnitChain,
} from '../schemas/common.js';
import type {
  OpenApiEndpointRegistration,
  OpenApiRegistrations,
  OpenApiSchemaRegistration,
  OpenApiTagDefinition,
} from './types.js';

/** 域标签表；端点 `tags` 必须引用这里的名称。 */
export const OPENAPI_TAGS: readonly OpenApiTagDefinition[] = [
  { name: 'auth', description: '认证、Passkey、密码兜底、恢复码、会话' },
  { name: 'family', description: '家庭、成员、邀请、偏好与家庭设置' },
  { name: 'spaces', description: '房间、柜体、结构 validate/apply、场景与位置树' },
  { name: 'containers', description: '格位内的收纳盒、嵌套、叠放与整体移动' },
  { name: 'items', description: '物品 CRUD、移动、拆分、状态、照片与历史' },
  { name: 'inventory', description: '库存、批次、流水、FEFO 建议与提醒阈值' },
  { name: 'catalog', description: '条码解析、家庭商品目录与目录快照' },
  { name: 'search', description: '关键词/拼音/别名检索与建议' },
  { name: 'ai', description: 'AI 识别、AI 找物、补全与用量' },
  { name: 'media', description: '上传会话、内容寻址文件与鉴权下载' },
  { name: 'models', description: '模型库（目录/工作台/revision/target/run/batch/发布/预览确认/资产）' },
  { name: 'notify', description: '站内通知、提醒规则与已读状态' },
  { name: 'jobs', description: '异步任务查询、SSE 进度与取消' },
  { name: 'home', description: '首页聚合' },
  { name: 'admin', description: 'PC 管理台统计、批量与运维只读' },
  { name: 'ops', description: '健康检查与运维端点' },
  { name: 'labels', description: '标签码、扫码解析、模板、渲染与打印记录' },
];

/** 全量枚举组件：模块命名空间中的 Zod 枚举按导出名登记，避免手抄取值。 */
const ENUM_COMPONENTS: Readonly<Record<string, z.ZodType>> = {
  UserStatus: enums.UserStatus,
  FamilyStatus: enums.FamilyStatus,
  Role: enums.Role,
  ApiRole: enums.ApiRole,
  InviteRole: enums.InviteRole,
  ChallengePurpose: enums.ChallengePurpose,
  ItemStatus: enums.ItemStatus,
  ItemMoveReason: enums.ItemMoveReason,
  CellKind: enums.CellKind,
  ContainerKind: enums.ContainerKind,
  CabinetTemplate: enums.CabinetTemplate,
  StockAction: enums.StockAction,
  FileKind: enums.FileKind,
  UploadMode: enums.UploadMode,
  UploadStatus: enums.UploadStatus,
  CatalogEntryStatus: enums.CatalogEntryStatus,
  CatalogScope: enums.CatalogScope,
  CatalogProductScope: enums.CatalogProductScope,
  CatalogProductStatus: enums.CatalogProductStatus,
  ModelReviewKind: enums.ModelReviewKind,
  ModelReviewDecision: enums.ModelReviewDecision,
  JobStatus: enums.JobStatus,
  JobType: enums.JobType,
  RunKind: enums.RunKind,
  RunStatus: enums.RunStatus,
  RunStepType: enums.RunStepType,
  RunWaitReason: enums.RunWaitReason,
  AiCapability: enums.AiCapability,
  AiCallStatus: enums.AiCallStatus,
  NotificationKind: enums.NotificationKind,
  NotificationState: enums.NotificationState,
  ReminderType: enums.ReminderType,
  ExportFormat: enums.ExportFormat,
  ExportStatus: enums.ExportStatus,
  AuditResult: enums.AuditResult,
  SceneDetail: enums.SceneDetail,
  SearchMode: enums.SearchMode,
  AiDraftMode: enums.AiDraftMode,
  CatalogLookupStatus: enums.CatalogLookupStatus,
  ModelResolveStatus: enums.ModelResolveStatus,
  FallbackHint: enums.FallbackHint,
  StackPreset: enums.StackPreset,
};

/** 枚举组件注册项：名称即组件名，说明指向权威枚举表。 */
const ENUM_SCHEMAS: readonly OpenApiSchemaRegistration[] = Object.entries(ENUM_COMPONENTS).map(
  ([name, schema]) => ({
    name,
    schema,
    description: `共享枚举「${name}」；取值与 docs/architecture/implementation/data-and-api.md §3.1 一致`,
  }),
);

/** 公共与结构相关组件注册项。 */
const CORE_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  {
    name: 'Problem',
    schema: Problem,
    description: 'RFC 9457 Problem+JSON 错误响应；`code` 来自错误码注册表',
    direction: 'output',
  },
  { name: 'FieldError', schema: FieldError, description: '字段级校验错误（路径 + 中文说明）' },
  {
    name: 'Capacity',
    schema: Capacity,
    description: '容量展示值（单位：件位）；`displayOnly` 恒为 true，不构成写入限制',
    direction: 'output',
  },
  { name: 'UnitChain', schema: UnitChain, description: '计量链：外包装 → 内包装 → 最小单位' },
  { name: 'CursorQuery', schema: CursorQuery, description: '游标分页查询参数（limit 默认 20）' },
  { name: 'EmptyRequest', schema: EmptyRequest, description: '无请求体端点使用的严格空对象' },
  { name: 'EmptyResponse', schema: EmptyResponse, description: '无响应体端点使用的成功响应' },
  {
    name: 'SseProgressEvent',
    schema: SseProgressEvent,
    description: 'SSE `progress` 事件数据（任务进度）',
    direction: 'output',
  },
  {
    name: 'SseDoneEvent',
    schema: SseDoneEvent,
    description: 'SSE `done` 事件数据（任务终态与结果摘要）',
    direction: 'output',
  },
  {
    name: 'SseErrorEvent',
    schema: SseErrorEvent,
    description: 'SSE `error` 事件数据（稳定错误码与文案）',
    direction: 'output',
  },
  {
    name: 'CabinetStructure',
    schema: CabinetStructure,
    description: '柜体结构值对象（guiwei.cabinet/2）；比例、规模与稳定 id 校验',
  },
  { name: 'CabinetStructureRow', schema: CabinetStructureRow, description: '结构行（层/抽屉/挂衣区）' },
  {
    name: 'CabinetStructureSection',
    schema: CabinetStructureSection,
    description: '结构分区（稳定 id、宽度比例与行集合）',
  },
  { name: 'CabinetDoors', schema: CabinetDoors, description: '门型：类型、扇数、把手与开启角度' },
  { name: 'CabinetMaterial', schema: CabinetMaterial, description: '材质：柜体/门板饰面与把手材质' },
  { name: 'CabinetOptions', schema: CabinetOptions, description: '渲染选项：背板与踢脚线' },
  {
    name: 'ErrorCode',
    schema: ErrorCode,
    description: '稳定错误码全集；未登记的 code 不得出现在响应中',
  },
  {
    name: 'WarningCode',
    schema: WarningCode,
    description: '警告码全集；出现在 200/202 响应的 warnings[]，不是错误',
  },
];

/** 运行时健康端点；`/healthz` 只查进程，`/readyz` 查依赖就绪。 */
const HEALTH_ENDPOINTS: readonly OpenApiEndpointRegistration[] = [
  {
    method: 'get',
    path: '/healthz',
    operationId: 'getHealthz',
    summary: '存活检查（只检查进程是否存活）',
    tags: ['ops'],
    permission: 'public',
    responses: [{ status: 200, description: '文本 `ok`' }],
  },
  {
    method: 'get',
    path: '/readyz',
    operationId: 'getReadyz',
    summary: '就绪检查（PostgreSQL、迁移版本、媒体目录可写、任务表可读）',
    tags: ['ops'],
    permission: 'public',
    responses: [
      { status: 200, description: '文本 `ready`' },
      { status: 503, description: '依赖未就绪；错误码 `NOT_READY`' },
    ],
  },
];

/**
 * 收集基础注册项。
 *
 * @returns 公共 schema、全量枚举组件、域标签与健康端点；供文档组合根与域注册项合并。
 */
export function collectBaseRegistrations(): OpenApiRegistrations {
  return {
    schemas: [...CORE_SCHEMAS, ...ENUM_SCHEMAS],
    endpoints: HEALTH_ENDPOINTS,
    tags: OPENAPI_TAGS,
  };
}
