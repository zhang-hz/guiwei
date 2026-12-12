/**
 * 模型库 CLI 共用装配与制品处理：服务组合根、环境级执行者快照、命令审计与发行物目录读写。
 *
 * 职责：
 * 1. 以与 API/Worker 同构的方式装配模型库 release/profile 服务（UoW、真实物品绑定端口、
 *    带媒体存储的资产端口）；
 * 2. 提供 CLI 环境级执行者快照（无家庭会话，角色 admin）与命令审计包装；
 * 3. 解析 `--artifact` 引用（ZIP 包 / 目录 / `.tar.gz` / `oss://`），安全解包、下载与清理临时目录；
 * 4. 读取发行物目录：`release.json` + `assets/<sha256>.bin`，逐字节校验摘要与大小；导出路径解析。
 *
 * 边界：不做领域校验（属于模型库服务）；不写 SQL、不复制发行物格式；不打印 secrets。
 * 依赖方向：本文件 → `@guiwei/backend` 的模型库服务/媒体仓储、CLI context/output；
 * 命令文件依赖本文件，本文件不反向依赖命令文件。
 *
 * 关键不变量：
 * - CLI 环境级命令使用系统作用域事务（无家庭会话），执行者角色固定 admin；
 * - 发行物目录中资产文件名是 64 位小写十六进制摘要，读取时校验 sha256 与大小；
 * - ZIP 包先经共享 `readReleasePackage` 全量校验（路径白名单/清单/摘要/SHA256SUMS）再物化到临时目录；
 * - 临时目录用后即删；tar.gz 成员路径不安全时拒绝解包。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §7、§8；
 * `docs/architecture/implementation/backend.md` §10.4（离线运维 CLI）。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import {
  clay,
  createItemModelBindingPort,
  createLocalMediaStore,
  createMediaModelAssetPort,
  createUnitOfWork,
  selectCommittedFileBySha,
  type UnitOfWork,
} from '@guiwei/backend';
import {
  MAX_RELEASE_PACKAGE_BYTES,
  readReleasePackage,
  type ModelReleaseManifest,
} from '@guiwei/shared';

import { recordCommandAudit, withCliContext, type CliContext, type GlobalOptions } from '../context.js';
import { CliUsageError, writeError } from '../output.js';

/** 归档/下载体积上限：防止把误指的大文件或压缩炸弹读入进程。 */
const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024;

/** 归档成员数量上限：发行物只含 release.json 与资产文件。 */
const MAX_ARCHIVE_ENTRIES = 200_000;

/** 临时目录前缀（同时用于运行中识别与清理）。 */
const TEMP_PREFIX = 'guiwei-model-library-';

/** 发行物 JSON 文件名。 */
export const RELEASE_FILE_NAME = 'release.json';

/** 发行物资产子目录名。 */
export const ASSETS_DIR_NAME = 'assets';

/** CLI 模型库服务集合。 */
export interface CliModelLibraryServices {
  /** 发行链服务。 */
  readonly release: clay.ModelLibraryReleaseService;
  /** RuntimeProfile 服务。 */
  readonly profile: clay.ModelLibraryProfileService;
  /** 媒体存储（导出复制资产字节）。 */
  readonly store: ReturnType<typeof createLocalMediaStore>;
  /** 事务边界（导出读取文件元数据使用系统事务）。 */
  readonly uow: UnitOfWork;
}

/**
 * 装配模型库 CLI 服务（命令结束由 context 关闭连接池）。
 *
 * @param context CLI 上下文。
 * @returns 模型库发行链/Profile 服务集合。
 */
export function createCliModelLibraryServices(context: CliContext): CliModelLibraryServices {
  const uow = createUnitOfWork({
    pool: context.pool,
    defaultStatementTimeoutMs: context.config.database.statementTimeoutMs,
    defaultTimeoutMs: context.config.database.transactionTimeoutMs,
  });
  const store = createLocalMediaStore({ root: context.config.media.root });
  const deps: clay.ModelLibraryServiceDeps = {
    uow,
    binding: createItemModelBindingPort() as unknown as clay.ModelBindingPort,
    // 导入暂存需要媒体存储写入；其余资产能力只读。
    assets: createMediaModelAssetPort(store) as unknown as clay.ModelAssetPort,
    clock: () => new Date(),
  };
  return {
    release: new clay.ModelLibraryReleaseService(deps),
    profile: new clay.ModelLibraryProfileService(deps),
    store,
    uow,
  };
}

/** CLI 环境级命令执行者（无家庭会话；环境级命令只校验管理员角色）。 */
export const CLI_ENVIRONMENT_ACTOR: clay.ModelLibraryActor = {
  userId: '00000000-0000-0000-0000-000000000000',
  memberId: '00000000-0000-0000-0000-000000000000',
  familyId: null,
  role: 'admin',
};

/**
 * 构造命令上下文。
 *
 * @param requestId 命令关联 id。
 * @returns 命令上下文。
 */
export function cliCommandContext(requestId: string): clay.CommandContext {
  return { requestId, actor: CLI_ENVIRONMENT_ACTOR };
}

/**
 * 运行写命令并写命令级审计（失败也写审计；审计失败只告警不改变退出码）。
 *
 * @param options 全局选项。
 * @param action 审计动作名。
 * @param summary 审计摘要（不得含敏感信息）。
 * @param work 命令实现。
 * @returns 进程退出码。
 */
export async function runAuditedModelLibraryCommand(
  options: GlobalOptions,
  action: string,
  summary: Readonly<Record<string, unknown>>,
  work: (context: CliContext, services: CliModelLibraryServices) => Promise<number>,
): Promise<number> {
  return withCliContext(options, async (context) => {
    try {
      const services = createCliModelLibraryServices(context);
      const code = await work(context, services);
      await recordCommandAudit(context, action, code === 0 ? 'success' : 'failure', {
        ...summary,
        exitCode: code,
      }).catch((error: unknown) => {
        writeError(`命令审计写入失败：${error instanceof Error ? error.message : String(error)}`);
      });
      return code;
    } catch (error: unknown) {
      await recordCommandAudit(context, action, 'failure', {
        ...summary,
        error: error instanceof Error ? error.message.slice(0, 300) : 'unknown',
      }).catch(() => undefined);
      throw error;
    }
  });
}

/**
 * 读取发行物目录中某摘要的资产字节并校验摘要。
 *
 * @param directory 发行物目录。
 * @param digest `sha256:` 摘要。
 * @returns 资产字节。
 * @throws {@link CliUsageError} 文件缺失、摘要不符或大小超限时抛出。
 */
export async function readArtifactAsset(
  directory: string,
  digest: string,
): Promise<Buffer> {
  const sha256Hex = digest.startsWith('sha256:') ? digest.slice('sha256:'.length) : digest;
  const filePath = join(directory, ASSETS_DIR_NAME, `${sha256Hex}.bin`);
  let bytes: Buffer;
  try {
    bytes = await readFile(filePath);
  } catch {
    throw new CliUsageError(`发行物资产缺失：${ASSETS_DIR_NAME}/${sha256Hex}.bin`);
  }
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== sha256Hex) {
    throw new CliUsageError(`发行物资产摘要不匹配：${sha256Hex}`);
  }
  return bytes;
}

/**
 * 读取导出环境的全部资产字节（流式读取 + 摘要/大小校验），供 ZIP 打包复用。
 *
 * @param services CLI 模型库服务。
 * @param manifest 发行物。
 * @returns 资产字节映射（`sha256:` 摘要 → 字节）。
 * @throws {@link CliUsageError} 媒体对象缺失或摘要/大小不一致时抛出。
 */
export async function readExportAssetBytes(
  services: CliModelLibraryServices,
  manifest: ModelReleaseManifest,
): Promise<Map<string, Uint8Array>> {
  const assets = new Map<string, Uint8Array>();
  for (const asset of manifest.assets) {
    const sha256Hex = asset.digest.slice('sha256:'.length);
    const file = await services.uow.runSystem({ requestId: 'cli:model-library:export-assets' }, (tx) =>
      selectCommittedFileBySha(tx, sha256Hex, null),
    );
    if (file === null) {
      throw new CliUsageError(`媒体存储缺少发行物资产：${asset.digest}`);
    }
    const objectStat = await services.store.statObject(file.storage_key);
    if (objectStat === null) {
      throw new CliUsageError(`媒体对象缺失：${asset.digest}`);
    }
    const hash = createHash('sha256');
    let sizeBytes = 0;
    const chunks: Buffer[] = [];
    const stream = services.store.getStream(file.storage_key);
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      hash.update(buffer);
      sizeBytes += buffer.length;
      chunks.push(buffer);
    }
    const actual = hash.digest('hex');
    if (actual !== sha256Hex || sizeBytes !== asset.sizeBytes) {
      throw new CliUsageError(`媒体对象与发行物摘要/大小不一致：${asset.digest}`);
    }
    assets.set(asset.digest, new Uint8Array(Buffer.concat(chunks)));
  }
  return assets;
}

/**
 * 解析 `model-library export` 的 ZIP 输出路径。
 *
 * @param defaultDirectory 未指定 `--out` 时的默认输出目录（配置的发行物制品目录）。
 * @param out `--out` 选项值；必须是 `.zip` 文件路径。
 * @param manifestDigest 发行物摘要（默认文件名取前 8 位十六进制）。
 * @returns 绝对 ZIP 文件路径。
 * @throws {@link CliUsageError} `--out` 不是 `.zip` 文件路径时抛出。
 */
export function resolveExportZipPath(
  defaultDirectory: string,
  out: string | undefined,
  manifestDigest: string,
): string {
  if (out !== undefined) {
    if (!/\.zip$/iu.test(out)) {
      throw new CliUsageError('--out 必须是 .zip 文件路径');
    }
    return resolve(out);
  }
  const hex = manifestDigest.startsWith('sha256:') ? manifestDigest.slice('sha256:'.length) : manifestDigest;
  return join(defaultDirectory, `model-library-${hex.slice(0, 8)}.zip`);
}

/**
 * 原子写入 ZIP 文件（先写临时文件再重命名，失败不留下半包）。
 *
 * @param targetPath 目标 ZIP 路径。
 * @param bytes ZIP 字节。
 */
export async function writeReleaseZip(targetPath: string, bytes: Uint8Array): Promise<void> {
  await mkdir(dirname(targetPath), { recursive: true });
  // 临时文件与目标同目录，保证 rename 原子；先删旧文件避免覆盖失败。
  const temp = `${targetPath}.${String(process.pid)}.${String(Date.now())}.tmp`;
  try {
    await writeFile(temp, bytes);
    await rm(targetPath, { force: true });
    await rename(temp, targetPath);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * 把发行物 ZIP 校验后物化为临时目录（`release.json` + `assets/<hex>.bin`），供现有导入流程使用。
 *
 * @param bytes ZIP 字节。
 * @param destination 临时目录。
 * @throws {@link CliUsageError} ZIP 校验失败（路径/清单/资产/摘要/SHA256SUMS）时抛出。
 */
export async function materializeReleasePackage(
  bytes: Uint8Array,
  destination: string,
): Promise<void> {
  let parsed;
  try {
    parsed = await readReleasePackage(bytes);
  } catch (error) {
    throw new CliUsageError(error instanceof Error ? error.message : '发行物 ZIP 校验失败');
  }
  await mkdir(join(destination, ASSETS_DIR_NAME), { recursive: true });
  await writeFile(
    join(destination, RELEASE_FILE_NAME),
    `${JSON.stringify(parsed.manifest, null, 2)}\n`,
    'utf8',
  );
  for (const [digest, content] of parsed.assets) {
    const sha256Hex = digest.slice('sha256:'.length);
    await writeFile(join(destination, ASSETS_DIR_NAME, `${sha256Hex}.bin`), content);
  }
}

/** 判断路径是否为 ZIP 发行物包。 */
function isZipPackage(filePath: string): boolean {
  return /\.zip$/iu.test(filePath);
}

/** 判断路径是否为 tar.gz 归档。 */
function isTarGz(filePath: string): boolean {
  return /\.(?:tar\.gz|tgz)$/iu.test(filePath);
}

/** 判断文件是否存在（普通文件）。 */
async function isFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
}

/**
 * 在解包/下载目录中定位含 `release.json` 的发行物目录（最多向下两层）。
 *
 * @param root 根目录。
 * @param depth 当前深度。
 * @returns 发行物目录；未找到返回 null。
 */
async function locateArtifactDirectory(root: string, depth = 0): Promise<string | null> {
  if (await isFile(join(root, RELEASE_FILE_NAME))) {
    return root;
  }
  if (depth >= 2) {
    return null;
  }
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const found = await locateArtifactDirectory(join(root, entry.name), depth + 1);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

/** 校验 tar 成员路径：拒绝绝对路径、`..` 段、反斜杠与 NUL。 */
function assertSafeTarEntry(name: string): void {
  if (
    name.length === 0 ||
    name.includes('\0') ||
    name.includes('\\') ||
    name.startsWith('/') ||
    /^[A-Za-z]:/u.test(name) ||
    name.split('/').some((segment) => segment === '..')
  ) {
    throw new CliUsageError(`tar.gz 含不安全路径：${name}`);
  }
}

/** 运行 tar 并返回 stdout；失败时给出可读错误（不打印归档内文件内容）。 */
function runTar(args: readonly string[]): string {
  const result = spawnSync('tar', [...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error !== undefined) {
    throw new CliUsageError(`无法执行 tar：${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = `${result.stderr ?? ''}`.trim().split('\n').slice(-3).join('；').slice(0, 300);
    throw new CliUsageError(`tar 执行失败${detail.length === 0 ? '' : `：${detail}`}`);
  }
  return result.stdout;
}

/**
 * 安全解包 tar.gz 到空目录。
 *
 * @param archive 归档路径。
 * @param destination 目标目录（必须已存在且为空）。
 * @throws {@link CliUsageError} 归档过大/成员过多/路径不安全/含非普通文件/解包失败时抛出。
 */
async function extractTarGz(archive: string, destination: string): Promise<void> {
  const info = await stat(archive);
  if (info.size > MAX_ARCHIVE_BYTES) {
    throw new CliUsageError('发行物归档超过 2 GiB 上限');
  }
  const names = runTar(['-tzf', archive])
    .split('\n')
    .map((line) => line.replace(/\r$/u, ''))
    .filter((line) => line.length > 0);
  if (names.length === 0) {
    throw new CliUsageError('发行物归档为空');
  }
  if (names.length > MAX_ARCHIVE_ENTRIES) {
    throw new CliUsageError('发行物归档成员过多');
  }
  for (const name of names) {
    assertSafeTarEntry(name);
  }
  for (const line of runTar(['-tvzf', archive]).split('\n')) {
    if (line.trim().length === 0) {
      continue;
    }
    const kind = line[0];
    if (kind !== '-' && kind !== 'd') {
      throw new CliUsageError('发行物归档只允许普通文件与目录');
    }
  }
  runTar(['-xzf', archive, '-C', destination, '--no-same-owner', '--no-same-permissions']);
}

/** 读取 ossutil 连接参数（值来自环境变量，不打印）。 */
function readOssutilEnv(): {
  readonly bin: string;
  readonly configFile: string;
  readonly endpoint: string;
} {
  const bin = (process.env['OSSUTIL_BIN'] ?? 'ossutil').trim();
  const configFile = (process.env['OSSUTIL_CONFIG'] ?? '').trim();
  const endpoint = (process.env['OSS_ENDPOINT'] ?? '').trim();
  if (configFile.length === 0) {
    throw new CliUsageError('oss:// 下载需要 OSSUTIL_CONFIG（ossutil 配置文件路径）');
  }
  if (endpoint.length === 0) {
    throw new CliUsageError('oss:// 下载需要 OSS_ENDPOINT（OSS endpoint）');
  }
  return { bin, configFile, endpoint };
}

/** 以 argv 方式调用 ossutil（不经 shell；失败时只回显尾部输出）。 */
function runOssutil(args: readonly string[]): void {
  const { bin, configFile, endpoint } = readOssutilEnv();
  const result = spawnSync(
    bin,
    [...args, '--force', '--config-file', configFile, '-e', endpoint],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  );
  if (result.error !== undefined) {
    throw new CliUsageError(`无法执行 ossutil：${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = `${result.stderr ?? ''}`.trim().split('\n').slice(-3).join('；').slice(0, 300);
    throw new CliUsageError(`ossutil 下载失败${detail.length === 0 ? '' : `：${detail}`}`);
  }
}

/**
 * 下载 `oss://` 发行物到临时目录。
 *
 * @param uri OSS 前缀（目录）或 `.tar.gz` 对象。
 * @param tempRoot 临时根目录（已存在）。
 * @returns 本地目录或归档路径。
 */
async function downloadOssArtifact(uri: string, tempRoot: string): Promise<string> {
  if (!/^oss:\/\/[A-Za-z0-9._-]+\/[A-Za-z0-9._/%-]+$/u.test(uri)) {
    throw new CliUsageError('oss:// 地址不合法：只接受 oss://bucket/prefix 或 oss://bucket/key.tar.gz');
  }
  const trimmed = uri.replace(/\/+$/u, '');
  const segments = trimmed.slice('oss://'.length).split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new CliUsageError('oss:// 地址不能包含空段、"." 或 ".."');
  }
  if (isTarGz(trimmed) || isZipPackage(trimmed)) {
    const target = join(tempRoot, isZipPackage(trimmed) ? 'artifact.zip' : 'artifact.tar.gz');
    runOssutil(['cp', trimmed, target]);
    return target;
  }
  const targetDir = join(tempRoot, 'artifact');
  await mkdir(targetDir, { recursive: true });
  runOssutil(['cp', '-r', `${trimmed}/`, targetDir]);
  return targetDir;
}

/**
 * 把 `--artifact` 引用解析为本地发行物目录（ZIP 包先全量校验再物化），并在结束后清理临时目录。
 *
 * @param artifact 目录、本地 ZIP、本地 tar.gz 或 `oss://` 地址。
 * @param work 使用发行物目录的调用。
 * @returns work 的返回值。
 */
export async function withArtifactDirectory<T>(
  artifact: string,
  work: (directory: string) => Promise<T>,
): Promise<T> {
  const tempDirs: string[] = [];
  try {
    let localPath = artifact;
    if (/^oss:\/\//iu.test(artifact)) {
      const temp = await mkdtemp(join(tmpdir(), TEMP_PREFIX));
      tempDirs.push(temp);
      localPath = await downloadOssArtifact(artifact, temp);
    }
    const info = await stat(localPath).catch(() => null);
    if (info === null) {
      throw new CliUsageError(`发行物不存在或不可读：${artifact}`);
    }
    if (info.isDirectory()) {
      const directory = await locateArtifactDirectory(localPath);
      if (directory === null) {
        throw new CliUsageError(`发行物目录缺少 ${RELEASE_FILE_NAME}：${localPath}`);
      }
      return await work(directory);
    }
    if (isZipPackage(localPath)) {
      if (info.size > MAX_RELEASE_PACKAGE_BYTES) {
        throw new CliUsageError('发行物 ZIP 超过 2 GiB 上限');
      }
      const bytes = await readFile(localPath);
      const extractDir = await mkdtemp(join(tmpdir(), TEMP_PREFIX));
      tempDirs.push(extractDir);
      await materializeReleasePackage(bytes, extractDir);
      return await work(extractDir);
    }
    if (!isTarGz(localPath)) {
      throw new CliUsageError('--artifact 只接受目录、.zip、.tar.gz/.tgz 归档或 oss:// 前缀');
    }
    const extractDir = await mkdtemp(join(tmpdir(), TEMP_PREFIX));
    tempDirs.push(extractDir);
    await extractTarGz(localPath, extractDir);
    const directory = await locateArtifactDirectory(extractDir);
    if (directory === null) {
      throw new CliUsageError('发行物归档缺少 release.json（或目录嵌套过深）');
    }
    return await work(directory);
  } finally {
    await Promise.all(
      tempDirs.map((directory) =>
        rm(directory, { recursive: true, force: true }).catch(() => undefined),
      ),
    );
  }
}

/**
 * 读取必填字符串选项。
 *
 * @param flags 命令行选项。
 * @param name 选项名（不含 `--`）。
 * @returns 非空选项值。
 * @throws {@link CliUsageError} 缺失或空值时抛出。
 */
export function requireFlag(flags: Readonly<Record<string, string>>, name: string): string {
  const value = flags[name]?.trim();
  if (value === undefined || value.length === 0) {
    throw new CliUsageError(`缺少必填参数 --${name}`);
  }
  return value;
}

/**
 * 读取可选字符串选项。
 *
 * @param flags 命令行选项。
 * @param name 选项名。
 * @returns 选项值；未提供返回 undefined。
 */
export function optionalFlag(
  flags: Readonly<Record<string, string>>,
  name: string,
): string | undefined {
  const value = flags[name]?.trim();
  return value === undefined || value.length === 0 ? undefined : value;
}

/**
 * 读取整数选项（范围校验）。
 *
 * @param flags 命令行选项。
 * @param name 选项名。
 * @param range 允许范围与是否必填。
 * @returns 解析后的整数；可选且未提供返回 undefined。
 * @throws {@link CliUsageError} 格式或范围非法时抛出。
 */
export function integerFlag(
  flags: Readonly<Record<string, string>>,
  name: string,
  range: { readonly min: number; readonly max: number; readonly required?: boolean },
): number | undefined {
  const raw = optionalFlag(flags, name);
  if (raw === undefined) {
    if (range.required === true) {
      throw new CliUsageError(`缺少必填参数 --${name}`);
    }
    return undefined;
  }
  if (!/^[0-9]+$/u.test(raw)) {
    throw new CliUsageError(`--${name} 必须是 ${String(range.min)}..${String(range.max)} 的整数`);
  }
  const value = Number(raw);
  if (value < range.min || value > range.max) {
    throw new CliUsageError(`--${name} 必须是 ${String(range.min)}..${String(range.max)} 的整数`);
  }
  return value;
}

/**
 * 校验命令没有收到未声明的选项（避免 silent ignore）。
 *
 * @param flags 命令行选项。
 * @param allowed 允许的选项名集合。
 * @throws {@link CliUsageError} 存在未声明选项时抛出。
 */
export function assertKnownFlags(
  flags: Readonly<Record<string, string>>,
  allowed: readonly string[],
): void {
  const allowedSet = new Set(allowed);
  for (const name of Object.keys(flags)) {
    if (!allowedSet.has(name)) {
      throw new CliUsageError(`未知参数 --${name}`);
    }
  }
}

/**
 * 校验破坏性命令的显式确认。
 *
 * @param flags 命令行选项。
 * @param action 动作描述（错误文案使用）。
 * @throws {@link CliUsageError} 缺少 `--yes` 时抛出。
 */
export function requireConfirmation(
  flags: Readonly<Record<string, string>>,
  action: string,
): void {
  const raw = flags['yes']?.trim().toLowerCase();
  if (raw === undefined || !['true', '1', 'yes'].includes(raw)) {
    throw new CliUsageError(`${action} 是破坏性操作，需要显式 --yes 确认`);
  }
}
