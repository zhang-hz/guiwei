/**
 * 模型库内容身份与视图派生函数：摘要规范化、资产清单校验、目录/详情/工作台视图组装，
 * 以及部署级模型资产公开 URL 配置。
 *
 * 职责：把「内容身份必须由登记环境按规范化口径计算」「revision 资产清单完整」「目录/详情/工作台
 * 视图字段派生」固化为纯函数，服务层只做查询与事务编排，路由层不复制派生规则；
 * 模型资产 URL 由 API 组合根在注册路由前配置公开基址，其余进程保持同源路径。
 *
 * 边界：不读写数据库、不访问媒体存储；不计算评价/测量语义（内容链拥有）；不做权限判定。
 *
 * 依赖方向：只依赖 `node:crypto` 与 `@guiwei/shared`（模型库 DTO 类型与 API 基路径常量）。
 *
 * 关键不变量：
 * - `content_digest = "sha256:" + SHA-256(canonical(content))`，规范化覆盖 runtimeProfile、
 *   sourceDigest、irAssetDigest、按 role+digest 升序的资产清单、versionVector；
 * - 对象键按 PostgreSQL `jsonb` 的输出顺序（先 UTF-8 字节长度、再字节序）排序，数组保持约定顺序，
 *   数字使用 JSON 最短往返表示；同一内容在任何环境得到同一摘要；
 * - 资产清单必须含且仅含一个 `ir` 项，且与 `irAssetDigest` 一致；发布门禁要求至少一个 hero 预览。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §3.3、§7.2、§11.5；
 * 迁移期摘要口径见 `packages/backend/migrations/0037_model_library.sql` 文件头。
 */
import { createHash } from 'node:crypto';

import {
  API_BASE_PATH,
  type ModelAssetDigest,
  type ModelCatalogItem,
  type ModelDetailRevision,
  type ModelRevisionAsset,
  type WorkbenchModelView,
} from '@guiwei/shared';

import { assetInvalid, validationFailed } from './errors.js';
import type {
  LibraryStateRow,
  ModelRow,
  ModelRevisionAssetRow,
  ModelRevisionRow,
  ModelRunRow,
  ModelTargetRow,
} from './types.js';

/** 内容寻址摘要的稳定正则。 */
export const MODEL_ASSET_DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;

/** 允许的资产角色集合。 */
const ASSET_ROLES: ReadonlySet<string> = new Set([
  'preview_hero',
  'preview_front',
  'preview_right',
  'preview_back',
  'preview_left',
  'cover',
  'evidence',
  'ir',
]);

/** 预览角色 → 目录/详情的视图标识。 */
const PREVIEW_VIEWS: Readonly<Record<string, ModelDetailRevision['previews'][number]['view']>> = {
  preview_hero: 'hero',
  preview_front: 'front',
  preview_right: 'right',
  preview_back: 'back',
  preview_left: 'left',
};

/** 视图输出顺序（hero 先，再技术四视图）。 */
const VIEW_ORDER: readonly ModelDetailRevision['previews'][number]['view'][] = [
  'hero',
  'front',
  'right',
  'back',
  'left',
];

/**
 * 判断字符串是否为合法内容寻址摘要。
 *
 * @param value 候选值。
 * @returns 合法返回 true。
 */
export function isModelAssetDigest(value: unknown): value is ModelAssetDigest {
  return typeof value === 'string' && MODEL_ASSET_DIGEST_PATTERN.test(value);
}

/**
 * 由 64 位小写十六进制摘要构造内容寻址摘要。
 *
 * @param sha256Hex sha256 十六进制（64 位小写）。
 * @returns `sha256:<hex>`。
 * @throws {@link import('./errors.js').ModelLibraryError} 格式非法时 422。
 */
export function toModelAssetDigest(sha256Hex: string): string {
  if (!/^[0-9a-f]{64}$/u.test(sha256Hex)) {
    throw assetInvalid('资产摘要必须是 64 位小写十六进制');
  }
  return `sha256:${sha256Hex}`;
}

/**
 * JSON 值的键排序（模拟 PostgreSQL `jsonb` 输出顺序：先按 UTF-8 字节长度、再按字节序）。
 *
 * @param a 键 a。
 * @param b 键 b。
 * @returns 比较结果。
 */
function compareJsonbKeys(a: string, b: string): number {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) {
    return left.length - right.length;
  }
  return Buffer.compare(left, right);
}

/**
 * 把任意 JSON 值转为规范化 JSON 文本。
 *
 * @param value 任意 JSON 值。
 * @returns 无空白、对象键按 jsonb 顺序、数字最短往返表示的 JSON 文本。
 * @throws {@link import('./errors.js').ModelLibraryError} 含非 JSON 值时 422。
 */
export function canonicalJsonText(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw validationFailed('规范化内容含非有限数字');
    }
    return JSON.stringify(value);
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJsonText(entry)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort(compareJsonbKeys);
    const entries = keys.map(
      (key) => `${JSON.stringify(key)}:${canonicalJsonText(record[key])}`,
    );
    return `{${entries.join(',')}}`;
  }
  throw validationFailed('规范化内容含非 JSON 值');
}

/** revision 内容身份的计算输入（登记环境提交）。 */
export interface RevisionContentIdentityInput {
  /** 内容所属 RuntimeProfile。 */
  readonly runtimeProfile: string;
  /** 创作 Source 规范化摘要；导入环境/不可重编译为 null。 */
  readonly sourceDigest: string | null;
  /** 运行 IR 资产摘要。 */
  readonly irAssetDigest: string;
  /** 资产清单。 */
  readonly assets: readonly ModelRevisionAsset[];
  /** 版本向量。 */
  readonly versionVector: Readonly<Record<string, unknown>>;
}

/**
 * 计算 revision 内容摘要（登记环境签发的不可变内容身份）。
 *
 * @param input 内容身份输入。
 * @returns `sha256:` + 64 位十六进制摘要。
 * @throws {@link import('./errors.js').ModelLibraryError} 输入结构非法时 422。
 */
export function computeRevisionContentDigest(input: RevisionContentIdentityInput): string {
  assertAssetInventory(input.irAssetDigest, input.assets);
  const canonical = canonicalJsonText({
    format: 'guiwei.model-revision-content',
    formatVersion: 1,
    runtimeProfile: input.runtimeProfile,
    sourceDigest: input.sourceDigest,
    irAssetDigest: input.irAssetDigest,
    assets: normalizeAssetsForDigest(input.assets),
    versionVector: input.versionVector,
  });
  return `sha256:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`;
}

/**
 * 资产排序口径：按 role、digest、ordinal 升序，用于摘要与输出稳定性。
 *
 * @param assets 资产清单。
 * @returns 排序后的新数组。
 */
export function normalizeAssetsForDigest(
  assets: readonly ModelRevisionAsset[],
): readonly ModelRevisionAsset[] {
  return [...assets]
    .map((asset) => ({
      digest: asset.digest,
      role: asset.role,
      ordinal: asset.ordinal,
      sizeBytes: asset.sizeBytes,
      mime: asset.mime,
    }))
    .sort(
      (a, b) =>
        a.role.localeCompare(b.role) ||
        a.digest.localeCompare(b.digest) ||
        a.ordinal - b.ordinal,
    );
}

/**
 * 校验 revision 资产清单结构：非空、角色合法、含且仅含一个 ir 项、ir 与清单一致、字段合法。
 *
 * @param irAssetDigest IR 资产摘要。
 * @param assets 资产清单。
 * @throws {@link import('./errors.js').ModelLibraryError} 结构非法时 422 `MODEL_ASSET_INVALID`。
 */
export function assertAssetInventory(
  irAssetDigest: string,
  assets: readonly ModelRevisionAsset[],
): void {
  if (!isModelAssetDigest(irAssetDigest)) {
    throw assetInvalid('IR 资产摘要必须是 sha256 内容摘要');
  }
  if (!Array.isArray(assets) || assets.length === 0) {
    throw assetInvalid('revision 资产清单不能为空');
  }
  const seen = new Set<string>();
  let irCount = 0;
  for (const asset of assets) {
    if (!ASSET_ROLES.has(asset.role)) {
      throw assetInvalid(`未知资产角色：${String(asset.role)}`);
    }
    if (!isModelAssetDigest(asset.digest)) {
      throw assetInvalid('资产摘要必须是 sha256 内容摘要');
    }
    if (!Number.isInteger(asset.ordinal) || asset.ordinal < 0) {
      throw assetInvalid('资产序号必须是非负整数');
    }
    if (!Number.isInteger(asset.sizeBytes) || asset.sizeBytes < 0) {
      throw assetInvalid('资产大小必须是非负整数');
    }
    if (typeof asset.mime !== 'string' || asset.mime.length === 0) {
      throw assetInvalid('资产媒体类型不能为空');
    }
    const key = `${asset.role}:${asset.digest}:${asset.ordinal}`;
    if (seen.has(key)) {
      throw assetInvalid('资产清单存在重复项');
    }
    seen.add(key);
    if (asset.role === 'ir') {
      irCount += 1;
      if (asset.digest !== irAssetDigest) {
        throw assetInvalid('IR 资产清单项与 irAssetDigest 不一致');
      }
    }
  }
  if (irCount !== 1) {
    throw assetInvalid('revision 资产清单必须包含且仅包含一个 ir 项');
  }
}

/**
 * 判断资产清单是否含有发布所需的 hero 预览。
 *
 * @param assets 资产清单。
 * @returns 有 hero 预览返回 true。
 */
export function hasHeroPreview(assets: readonly ModelRevisionAsset[]): boolean {
  return assets.some((asset) => asset.role === 'preview_hero');
}

/**
 * 列出需要解析媒体文件的资产摘要（IR 资产按迁移缺口不参与目录完整性判定）。
 *
 * @param assets 资产清单。
 * @returns 去重后的 sha256 十六进制集合（不含 ir）。
 */
export function resolvableAssetShas(assets: readonly ModelRevisionAsset[]): readonly string[] {
  const shas = new Set<string>();
  for (const asset of assets) {
    if (asset.role === 'ir') {
      continue;
    }
    shas.add(asset.digest.slice('sha256:'.length));
  }
  return [...shas];
}

/**
 * 已配置的公开模型资产基址（部署级；`undefined` 表示保持同源私有路径）。
 *
 * @remarks 仅由 API 组合根在注册路由前配置；Worker/CLI 不读取部署 CDN 配置，避免模型资产 URL 在
 * 无客户端消费方的进程中固化。
 */
let configuredModelAssetBaseUrl: string | undefined;

/**
 * 配置模型资产内容地址的公开基址（API 组合根调用）。
 *
 * @param baseUrl 公开 CDN 基址；`undefined` 或空字符串表示恢复同源私有路径。
 * @remarks 尾部斜杠会归一化；本函数设置模块级不可变配置，同一进程内后续 URL 生成全部生效。
 * API 组合根必须在注册路由前调用，测试默认不配置。
 */
export function configureModelAssetBaseUrl(baseUrl?: string): void {
  const normalized = baseUrl?.trim().replace(/\/+$/u, '');
  configuredModelAssetBaseUrl =
    normalized === undefined || normalized === '' ? undefined : normalized;
}

/**
 * 模型资产内容地址。
 *
 * @param digest 内容寻址摘要（`sha256:<hex>` 或裸 64 位十六进制）。
 * @returns 配置公开基址时形如 `https://cdn.example/api/v1/cdn/model-assets/<sha256>`；
 * 未配置时形如 `/api/v1/model-assets/<sha256>` 的同源私有地址。
 * @remarks URL 不含存储路径；公开能力 URL 由 API 的 CDN 路由提供无会话只读读取。
 */
export function modelAssetUrl(digest: string): string {
  const sha256Hex = digest.startsWith('sha256:')
    ? digest.slice('sha256:'.length)
    : digest;
  return configuredModelAssetBaseUrl === undefined
    ? `${API_BASE_PATH}/model-assets/${sha256Hex}`
    : `${configuredModelAssetBaseUrl}${API_BASE_PATH}/cdn/model-assets/${sha256Hex}`;
}

/**
 * 从资产清单派生详情预览列表（按 hero/front/right/back/left 顺序，缺失视图省略）。
 *
 * @param assets 资产清单。
 * @returns 预览列表。
 */
export function previewsFromAssets(
  assets: readonly ModelRevisionAsset[],
): ModelDetailRevision['previews'] {
  const byView = new Map<string, { assetDigest: string; contentUrl: string }>();
  for (const asset of assets) {
    const view = PREVIEW_VIEWS[asset.role];
    if (view === undefined || byView.has(view)) {
      continue;
    }
    byView.set(view, {
      assetDigest: asset.digest,
      contentUrl: modelAssetUrl(asset.digest),
    });
  }
  return VIEW_ORDER.flatMap((view) => {
    const entry = byView.get(view);
    return entry === undefined ? [] : [{ view, ...entry }];
  });
}

/**
 * 选择目录/详情封面：显式封面优先，否则当前 revision 的 hero 预览。
 *
 * @param model 模型行。
 * @param revision 当前 revision 行；草稿为 null。
 * @returns 封面内容摘要或 null。
 */
export function pickCoverDigest(
  model: Pick<ModelRow, 'cover_asset_digest'>,
  revision: Pick<ModelRevisionRow, 'assets'> | null,
): string | null {
  if (model.cover_asset_digest !== null) {
    return model.cover_asset_digest;
  }
  const hero = revision?.assets.find((asset) => asset.role === 'preview_hero');
  return hero?.digest ?? null;
}

/**
 * 从 revision 资产中取 hero 预览地址（目录 coverUrl 缺省）。
 *
 * @param revision 当前 revision 行。
 * @returns 内容地址或 null。
 */
export function heroPreviewUrl(revision: Pick<ModelRevisionRow, 'assets'>): string | null {
  const hero = revision.assets.find((asset) => asset.role === 'preview_hero');
  return hero === undefined ? null : modelAssetUrl(hero.digest);
}

/**
 * 组装目录项当前 revision 投影。
 *
 * @param revision 当前 revision 行。
 * @returns 目录项 revision 投影。
 */
export function catalogRevisionOf(
  revision: Pick<ModelRevisionRow, 'content_digest' | 'runtime_profile' | 'assets' | 'measurements'>,
): ModelCatalogItem['currentRevision'] {
  return {
    contentDigest: revision.content_digest,
    runtimeProfile: revision.runtime_profile,
    previewUrls: previewsFromAssets(revision.assets).map((preview) => preview.contentUrl),
    measurements: revision.measurements,
  };
}

/**
 * 派生模型状态（没有数据库状态列）。
 *
 * @param model 模型行。
 * @returns 有当前指针为 published，否则 draft。
 */
export function modelStatusOf(
  model: Pick<ModelRow, 'cover_asset_digest' | 'current_revision_digest'>,
): 'draft' | 'published' {
  return model.current_revision_digest === null ? 'draft' : 'published';
}

/**
 * 组装工作台 latestTarget / activeRun 派生字段。
 *
 * @param latestTarget 最近 target 行（可空）。
 * @param activeRun 活跃 run 行（可空）。
 * @param hasCancelRequest 活跃 run 是否已有取消请求。
 * @returns 工作台行的两个派生字段。
 */
export function workbenchExecutionOf(
  latestTarget: ModelTargetRow | null,
  activeRun: ModelRunRow | null,
  hasCancelRequest: boolean,
): Pick<WorkbenchModelView, 'latestTarget' | 'activeRun'> {
  return {
    latestTarget:
      latestTarget === null
        ? null
        : { id: latestTarget.id, status: latestTarget.status, updatedAt: latestTarget.updated_at.toISOString() },
    activeRun:
      activeRun === null
        ? null
        : {
            id: activeRun.id,
            status: activeRun.status === 'queued' ? 'queued' : 'running',
            cancelRequested: hasCancelRequest,
          },
  };
}

/**
 * 由 target 状态集合重算批次状态。
 *
 * @param targets 批次内 target 状态；空批次保持 `open`。
 * @param current 当前批次状态（取消是单向终态，保持 cancelled）。
 * @returns 目标批次状态。
 */
export function computeBatchStatus(
  targets: readonly ModelTargetRow['status'][],
  current: ModelBatchRowLike['status'],
): ModelBatchRowLike['status'] {
  if (current === 'cancelled') {
    return 'cancelled';
  }
  if (targets.length === 0) {
    return current === 'running' ? 'running' : 'open';
  }
  const terminal = targets.every(
    (status) => status === 'done' || status === 'failed' || status === 'cancelled',
  );
  if (!terminal) {
    return 'running';
  }
  const anyFailed = targets.some((status) => status === 'failed');
  return anyFailed ? 'failed' : 'done';
}

/** 批次状态的最小结构。 */
interface ModelBatchRowLike {
  /** 批次状态。 */
  readonly status: 'open' | 'running' | 'done' | 'failed' | 'cancelled';
}

/**
 * 判断 revision 是否为当前 RuntimeProfile。
 *
 * @param revision revision 行。
 * @param state 环境状态行。
 * @returns profile 匹配返回 true。
 */
export function isCurrentRuntimeProfile(
  revision: Pick<ModelRevisionRow, 'runtime_profile'>,
  state: Pick<LibraryStateRow, 'active_runtime_profile'>,
): boolean {
  return revision.runtime_profile === state.active_runtime_profile;
}

/**
 * 把数据库资产清单（JSON）规范化为共享 DTO 资产数组。
 *
 * @param assets 数据库 JSON 资产清单。
 * @returns 共享 DTO 资产数组。
 */
export function assetsOf(assets: readonly ModelRevisionAssetRow[]): readonly ModelRevisionAsset[] {
  return assets.map((asset) => ({
    digest: asset.digest,
    role: asset.role,
    ordinal: asset.ordinal,
    sizeBytes: asset.sizeBytes,
    mime: asset.mime,
  }));
}
