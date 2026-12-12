/**
 * 模型库发行物 ZIP 包读写契约（CLI 导出/导入与后续 UI 共用的唯一编解码实现）。
 *
 * 职责：把 `ModelReleaseManifest` 与全量资产字节打包为统一 ZIP（`release.json` +
 * `assets/<64hex>.bin` + `SHA256SUMS`），并在读取时做不可信输入校验：成员路径白名单、
 * 清单 schema、资产全量/无多余、大小与 SHA-256、SHA256SUMS 覆盖与摘要、体积/数量上限。
 *
 * 格式：
 * ```text
 * release.zip
 * ├── release.json          # ModelReleaseManifest（2 空格缩进 + 结尾换行）
 * ├── assets/<64hex>.bin    # 资产原始字节（按摘要命名）
 * └── SHA256SUMS            # `<64hex>  <path>`，覆盖 release.json 与全部资产
 * ```
 *
 * 边界：不校验 `manifestDigest` 的业务语义（由后端 `previewImport/applyImport` 复算并拒绝）；
 * 不写数据库/媒体存储；不做 ZIP 以外的归档兼容（旧目录/tar.gz 由 CLI 层兼容）。不信任 ZIP
 * 成员路径，不按路径直接落盘——读取只返回内存数据，由调用方决定如何安全暂存。
 * 依赖方向：只依赖 `zod`（经清单 schema）与 `fflate`（ZIP 编解码）；Node 与浏览器均可加载
 * （SHA-256 使用 Web Crypto，不依赖 `node:crypto`）。
 *
 * 关键不变量：
 * - 打包资产集合与 `manifest.assets` 一一对应（缺一/多一都拒绝）；
 * - 每个资产文件名等于其 SHA-256 十六进制摘要，字节摘要与大小必须与清单一致；
 * - `SHA256SUMS` 必须覆盖且仅覆盖 `release.json` 与清单资产文件，逐行摘要必须匹配；
 * - 成员数量/单文件/总解压体积有限，防止压缩炸弹与误指大文件。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §7（发行物格式与摘要）；
 * `docs/architecture/implementation/backend.md` §10.4（离线运维 CLI）。
 */

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

import { ModelReleaseManifest } from './schemas/model-library.js';

/** ZIP 包输入字节上限（2 GiB；与 CLI 归档上限一致）。 */
export const MAX_RELEASE_PACKAGE_BYTES = 2 * 1024 * 1024 * 1024;
/** ZIP 包解压后总字节上限（2 GiB；防止压缩炸弹）。 */
export const MAX_RELEASE_PACKAGE_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024;
/** ZIP 成员数量上限（发行物只含清单、校验和与资产）。 */
export const MAX_RELEASE_PACKAGE_ENTRIES = 200_000;
/** `release.json` 最大字节数。 */
export const MAX_RELEASE_JSON_BYTES = 64 * 1024 * 1024;
/** `SHA256SUMS` 最大字节数。 */
export const MAX_SHA256SUMS_BYTES = 32 * 1024 * 1024;

/** 发行物 ZIP 内清单文件名。 */
export const RELEASE_PACKAGE_MANIFEST_FILE = 'release.json';
/** 发行物 ZIP 内校验和文件名。 */
export const RELEASE_PACKAGE_SUMS_FILE = 'SHA256SUMS';
/** 发行物 ZIP 内资产目录前缀。 */
export const RELEASE_PACKAGE_ASSETS_DIR = 'assets/';

/** 发行物包错误码（CLI/调用方统一识别）。 */
export const RELEASE_PACKAGE_ERROR_CODE = 'RELEASE_PACKAGE_INVALID';

/**
 * 发行物包解析/打包失败。
 *
 * @remarks 详情只描述结构/摘要/路径问题，不含归档内正文与敏感路径哈希；调用方应映射为
 * 可读 CLI/HTTP 错误，不把本错误直接暴露为 500。
 */
export class ReleasePackageError extends Error {
  /** 稳定错误码（`RELEASE_PACKAGE_INVALID`）。 */
  readonly code = RELEASE_PACKAGE_ERROR_CODE;

  /**
   * @param message 可读错误详情。
   */
  constructor(message: string) {
    super(message);
    this.name = 'ReleasePackageError';
  }
}

/** 读取结果：清单与按 `sha256:` 摘要索引的资产字节。 */
export interface ReleasePackage {
  /** 发行物清单。 */
  readonly manifest: ModelReleaseManifest;
  /** 资产字节（键为 `sha256:<64hex>`，值为原始字节副本）。 */
  readonly assets: ReadonlyMap<string, Uint8Array>;
}

/** 资产字节映射（键为 `sha256:` 摘要或 64hex；打包时归一化）。 */
export type ReleasePackageAssetMap = ReadonlyMap<string, Uint8Array>;

/** 抛出发行物包错误。 */
function fail(message: string): never {
  throw new ReleasePackageError(message);
}

/**
 * 校验 `sha256:` 摘要格式并返回 64 位十六进制部分。
 *
 * @param digest 资产摘要。
 * @returns 十六进制摘要。
 * @throws {@link ReleasePackageError} 格式非法时抛出。
 */
function digestHex(digest: string): string {
  const match = /^sha256:([0-9a-f]{64})$/u.exec(digest);
  if (match === null) {
    return fail(`资产摘要格式非法：${digest.slice(0, 80)}`);
  }
  return match[1] as string;
}

/** 校验 ZIP 成员路径白名单并返回路径类型。 */
function classifyEntry(name: string): 'manifest' | 'sums' | 'asset' {
  if (name.length === 0 || name.includes('\0') || name.includes('\\') || name.startsWith('/')) {
    return fail(`ZIP 含非法成员路径：${name.slice(0, 120)}`);
  }
  if (name === RELEASE_PACKAGE_MANIFEST_FILE) {
    return 'manifest';
  }
  if (name === RELEASE_PACKAGE_SUMS_FILE) {
    return 'sums';
  }
  if (/^assets\/[0-9a-f]{64}\.bin$/u.test(name)) {
    return 'asset';
  }
  if (name.split('/').some((segment) => segment === '..' || segment === '.' || segment === '')) {
    return fail(`ZIP 含不安全成员路径：${name.slice(0, 120)}`);
  }
  return fail(`ZIP 含非法成员：${name.slice(0, 120)}`);
}

/**
 * 计算字节的 SHA-256 十六进制摘要（Web Crypto；Node 与浏览器同构）。
 *
 * @param bytes 字节。
 * @returns 64 位小写十六进制摘要。
 */
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * 校验清单内部资产引用完整（revision 资产、IR 与封面摘要都在全局资产清单中）。
 *
 * @param manifest 已通过 schema 的清单。
 * @throws {@link ReleasePackageError} 引用缺失时抛出。
 */
function assertManifestReferences(manifest: ModelReleaseManifest): void {
  const known = new Set<string>();
  for (const asset of manifest.assets) {
    if (known.has(asset.digest)) {
      fail(`清单资产重复：${asset.digest}`);
    }
    known.add(asset.digest);
  }
  for (const model of manifest.models) {
    const revision = model.currentRevision;
    for (const asset of revision.assets) {
      if (!known.has(asset.digest)) {
        fail(`revision 引用的资产不在清单资产中：${asset.digest}`);
      }
    }
    if (!known.has(revision.irAssetDigest)) {
      fail(`revision IR 资产不在清单资产中：${revision.irAssetDigest}`);
    }
    const cover = model.metadata.coverAssetDigest;
    if (cover !== null && !known.has(cover)) {
      fail(`封面资产不在清单资产中：${cover}`);
    }
  }
}

/** 资产文件路径（`assets/<64hex>.bin`）。 */
function assetPath(digest: string): string {
  return `${RELEASE_PACKAGE_ASSETS_DIR}${digestHex(digest)}.bin`;
}

/**
 * 打包发行物 ZIP。
 *
 * @param manifest 发行物清单（会被 schema 校验）。
 * @param assets 资产字节映射：必须与 `manifest.assets` 一一对应，键为 `sha256:` 摘要
 *   （也接受 64hex），字节大小与 SHA-256 必须与清单一致。
 * @returns ZIP 字节（deflate；路径排序固定，便于重复导出对比）。
 * @throws {@link ReleasePackageError} 清单非法/资产缺失或多余/大小或摘要不一致时抛出。
 */
export async function packReleasePackage(
  manifest: ModelReleaseManifest,
  assets: ReleasePackageAssetMap,
): Promise<Uint8Array> {
  const parsed = ModelReleaseManifest.safeParse(manifest);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(
      `release.json 结构非法${issue === undefined ? '' : `：${issue.path.join('.')} ${issue.message}`}`,
    );
  }
  const value = parsed.data;
  assertManifestReferences(value);

  const expected = new Map<string, { readonly sizeBytes: number }>();
  for (const asset of value.assets) {
    expected.set(digestHex(asset.digest), { sizeBytes: asset.sizeBytes });
  }
  const normalized = new Map<string, Uint8Array>();
  for (const [rawDigest, bytes] of assets) {
    const hex = rawDigest.startsWith('sha256:') ? digestHex(rawDigest) : digestHex(`sha256:${rawDigest}`);
    if (normalized.has(hex)) {
      fail(`资产重复：sha256:${hex}`);
    }
    if (!expected.has(hex)) {
      fail(`资产不在清单中：sha256:${hex}`);
    }
    normalized.set(hex, bytes);
  }
  if (normalized.size !== expected.size) {
    for (const hex of expected.keys()) {
      if (!normalized.has(hex)) {
        fail(`发行物资产缺失：sha256:${hex}`);
      }
    }
    fail('发行物资产数量与清单不一致');
  }

  const files: Record<string, Uint8Array> = {};
  const sumsLines: string[] = [];
  for (const asset of [...value.assets].sort((left, right) => left.digest.localeCompare(right.digest))) {
    const hex = digestHex(asset.digest);
    const bytes = normalized.get(hex) as Uint8Array;
    if (bytes.byteLength !== asset.sizeBytes) {
      fail(`资产大小与清单不一致：sha256:${hex}（${String(bytes.byteLength)} != ${String(asset.sizeBytes)}）`);
    }
    const actual = await sha256Hex(bytes);
    if (actual !== hex) {
      fail(`资产摘要与清单不一致：sha256:${hex}`);
    }
    const path = assetPath(asset.digest);
    files[path] = bytes;
    sumsLines.push(`${actual}  ${path}`);
  }

  const releaseJson = strToU8(`${JSON.stringify(value, null, 2)}\n`);
  if (releaseJson.byteLength > MAX_RELEASE_JSON_BYTES) {
    fail('release.json 超过体积上限');
  }
  const releaseHash = await sha256Hex(releaseJson);
  files[RELEASE_PACKAGE_MANIFEST_FILE] = releaseJson;
  sumsLines.push(`${releaseHash}  ${RELEASE_PACKAGE_MANIFEST_FILE}`);

  sumsLines.sort();
  files[RELEASE_PACKAGE_SUMS_FILE] = strToU8(`${sumsLines.join('\n')}\n`);
  const zipped = zipSync(files, { level: 6 });
  if (zipped.byteLength > MAX_RELEASE_PACKAGE_BYTES) {
    fail('发行物 ZIP 超过体积上限');
  }
  return zipped;
}

/**
 * 解析并校验发行物 ZIP。
 *
 * @param bytes ZIP 字节（不可信输入）。
 * @returns 清单与资产字节映射（资产键为 `sha256:<64hex>`）。
 * @throws {@link ReleasePackageError} ZIP 非法、路径不安全、成员超限、清单非法、资产缺失/多余、
 *   大小或 SHA-256 不符、`SHA256SUMS` 缺失或不一致时抛出。
 */
export async function readReleasePackage(bytes: Uint8Array): Promise<ReleasePackage> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    fail('发行物 ZIP 为空或类型非法');
  }
  if (bytes.byteLength > MAX_RELEASE_PACKAGE_BYTES) {
    fail('发行物 ZIP 超过体积上限');
  }
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    fail('发行物不是可解析的 ZIP 包');
  }
  const names = Object.keys(entries);
  if (names.length === 0) {
    fail('发行物 ZIP 为空');
  }
  if (names.length > MAX_RELEASE_PACKAGE_ENTRIES) {
    fail('发行物 ZIP 成员过多');
  }
  let totalBytes = 0;
  for (const name of names) {
    classifyEntry(name);
    totalBytes += entries[name]?.byteLength ?? 0;
    if (totalBytes > MAX_RELEASE_PACKAGE_UNCOMPRESSED_BYTES) {
      fail('发行物 ZIP 解压后超过体积上限');
    }
  }

  const manifestBytes = entries[RELEASE_PACKAGE_MANIFEST_FILE];
  if (manifestBytes === undefined) {
    fail(`发行物 ZIP 缺少 ${RELEASE_PACKAGE_MANIFEST_FILE}`);
  }
  if (manifestBytes.byteLength > MAX_RELEASE_JSON_BYTES) {
    fail('release.json 超过体积上限');
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(strFromU8(manifestBytes)) as unknown;
  } catch {
    fail('release.json 不是合法 JSON');
  }
  const parsed = ModelReleaseManifest.safeParse(parsedJson);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(
      `release.json 结构非法${issue === undefined ? '' : `：${issue.path.join('.')} ${issue.message}`}`,
    );
  }
  const manifest = parsed.data;
  assertManifestReferences(manifest);

  const sumsBytes = entries[RELEASE_PACKAGE_SUMS_FILE];
  if (sumsBytes === undefined) {
    fail(`发行物 ZIP 缺少 ${RELEASE_PACKAGE_SUMS_FILE}`);
  }
  if (sumsBytes.byteLength > MAX_SHA256SUMS_BYTES) {
    fail('SHA256SUMS 超过体积上限');
  }
  const expectedFiles = new Set(
    names.filter((name) => name !== RELEASE_PACKAGE_SUMS_FILE),
  );
  const sums = new Map<string, string>();
  const sumsLines = strFromU8(sumsBytes)
    .split('\n')
    .map((line) => line.replace(/\r$/u, ''));
  while (sumsLines.length > 0 && sumsLines[sumsLines.length - 1] === '') {
    sumsLines.pop();
  }
  for (const line of sumsLines) {
    const match = /^([0-9a-f]{64}) {2}(.+)$/u.exec(line);
    if (match === null) {
      fail('SHA256SUMS 行格式非法（应为 `<64hex>  <path>`）');
    }
    const path = match[2] as string;
    classifyEntry(path);
    if (path === RELEASE_PACKAGE_SUMS_FILE) {
      fail('SHA256SUMS 不得包含自身');
    }
    if (sums.has(path)) {
      fail(`SHA256SUMS 重复路径：${path}`);
    }
    sums.set(path, match[1] as string);
  }
  if (sums.size !== expectedFiles.size) {
    fail('SHA256SUMS 覆盖的文件与 ZIP 成员不一致');
  }
  for (const name of expectedFiles) {
    const expectedHash = sums.get(name);
    if (expectedHash === undefined) {
      fail(`SHA256SUMS 缺少文件：${name}`);
    }
    const actual = await sha256Hex(entries[name] as Uint8Array);
    if (actual !== expectedHash) {
      fail(`SHA256SUMS 摘要不匹配：${name}`);
    }
  }

  const assets = new Map<string, Uint8Array>();
  for (const asset of manifest.assets) {
    const hex = digestHex(asset.digest);
    const entryName = assetPath(asset.digest);
    const content = entries[entryName];
    if (content === undefined) {
      fail(`发行物资产缺失：${entryName}`);
    }
    if (content.byteLength !== asset.sizeBytes) {
      fail(`资产大小与清单不一致：sha256:${hex}`);
    }
    const actual = await sha256Hex(content);
    if (actual !== hex) {
      fail(`资产摘要与清单不一致：sha256:${hex}`);
    }
    assets.set(`sha256:${hex}`, content);
  }
  const assetFileCount = names.filter((name) => name.startsWith(RELEASE_PACKAGE_ASSETS_DIR)).length;
  if (assetFileCount !== manifest.assets.length) {
    fail('发行物 ZIP 含清单之外的资产文件');
  }
  return { manifest, assets };
}
