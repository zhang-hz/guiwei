#!/usr/bin/env node
/**
 * 本地 release 产物的构建原语：迁移包、站点包、API/Worker 镜像与 renderer 镜像。
 *
 * 职责：在已裁剪的构建上下文上复用仓库现有构建命令，产出四个可部署资产：
 * `migrations-<id>.tar.gz`、`site-<id>.tar.gz`、`app-<id>.tar.gz`、`renderer-<id>.tar.gz`；
 * 只执行构建与打包，不生成 `SHA256SUMS`/`build-info`，不推送 registry。
 *
 * 边界：不运行测试、不部署、不传输；不修改 Dockerfile、pnpm 配置或业务源码；不读取 secrets。
 *
 * 依赖方向：Node 内置模块、`release-common.mjs`、`release-stage.mjs`；`release-build.mjs`
 * 依赖本文件，禁止本文件反向依赖入口。
 *
 * 关键不变量：
 * - 构建上下文必须是 `prepareBuildContext()` 产出的裁剪目录，避免把本机依赖带入镜像；
 * - 迁移文件按文件名排序且版本唯一；站点入口/PWA 文件必须存在；产物为空即失败；
 * - 站点构建使用显式基址注入 `VITE_ASSET_BASE_URL`，站点包元数据不记录该基址；
 * - 镜像只使用仓库 Dockerfile 与固定基础镜像，构建后以 `docker save` 落盘，不 push；
 * - 每个构建/打包/保存步骤都有显式超时（受 bundle 总预算约束），不会无界挂起；
 * - 镜像源由 `NPM_REGISTRY`/`APT_MIRROR`/`PLAYWRIGHT_DOWNLOAD_HOST` 环境变量透传为 build-arg；
 *   未设置时使用 Dockerfile 默认（国内源），GitHub Actions 设置国际源。
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';

import {
  CiError,
  EXIT,
  REPO_ROOT,
  hashText,
  runCapture,
  walkDirectory,
  writeJsonFile,
} from './release-common.mjs';
import { BASE_IMAGE_REFERENCE, runStep, saveImages } from './release-stage.mjs';

/** SQL 迁移文件名模式；版本号由文件名前缀唯一确定。 */
const MIGRATION_FILE_PATTERN = /^(\d{4})_[A-Za-z0-9_]+\.sql$/u;

/** 各类构建步骤的显式超时；镜像自身的下载/安装还有 Dockerfile 内 `timeout` 兜底。 */
const STEP_TIMEOUT_MS = Object.freeze({
  package: 120_000,
  siteBuild: 600_000,
  imageBuild: 1_300_000,
  // renderer 的 install-deps 在 Debian 13 上需安装 200+ 个包（Dockerfile 内预算 1800s）；
  // 外层步骤必须大于该预算并留出 build/save 时间，否则会在 Dockerfile 自身超时前先被杀掉。
  rendererBuild: 2_400_000,
  imageSave: 300_000,
});

/** 可透传为镜像 build-arg 的镜像源环境变量；未设置时保留 Dockerfile 默认（国内源）。 */
const MIRROR_BUILD_ARG_ENV = Object.freeze([
  ['NPM_REGISTRY', 'NPM_REGISTRY'],
  ['APT_MIRROR', 'APT_MIRROR'],
  ['PLAYWRIGHT_DOWNLOAD_HOST', 'PLAYWRIGHT_DOWNLOAD_HOST'],
]);

/**
 * 读取镜像源覆盖参数。
 *
 * 本地构建不设置这些变量，使用 Dockerfile 默认的国内镜像；GitHub Actions 的 workflow env
 * 设置国际源后经 `--build-arg` 传入，保证同一 Dockerfile 在两类环境都使用正确来源。
 *
 * @param {Record<string, string|undefined>} [env] 环境变量（默认 process.env）。
 * @returns {string[]} 可直接拼进命令行的 `--build-arg KEY=VALUE` 序列；无覆盖时为空。
 * @throws {CiError} 取值含空白/引号/美元符号时抛出（避免命令行注入与静默拼接错误）。
 */
function mirrorBuildArgs(env = process.env) {
  const args = [];
  for (const [envName, argName] of MIRROR_BUILD_ARG_ENV) {
    const value = (env[envName] ?? '').trim();
    if (value.length === 0) continue;
    if (/[\s"'`$]/u.test(value)) {
      throw new CiError(`镜像构建参数 ${envName} 含空白、引号或美元符号：${value}`, EXIT.USAGE);
    }
    args.push('--build-arg', `${argName}=${value}`);
  }
  return args;
}

/**
 * 生成迁移包：有序 SQL、版本与逐文件摘要清单。
 *
 * @param {Object} options 构建参数。
 * @param {string} options.stagingDir staging 目录。
 * @param {string} options.logsDir 日志目录。
 * @param {Array<Object>} options.steps 步骤耗时记录。
 * @param {string} options.releaseId release-id。
 * @param {string} options.commit HEAD commit。
 * @param {string} options.builtAt 构建时间。
 * @param {number} options.deadlineAtMs bundle 总预算截止时间戳。
 * @returns {Promise<{fileName: string, outputPath: string, manifest: Object}>} 迁移包元数据。
 * @throws {CiError} 迁移目录缺失、为空、命名非法或打包失败时抛出。
 */
export async function buildMigrationsPackage({
  stagingDir,
  logsDir,
  steps,
  releaseId,
  commit,
  builtAt,
  deadlineAtMs,
}) {
  const sourceDir = join(REPO_ROOT, 'packages', 'backend', 'migrations');
  if (!existsSync(sourceDir)) {
    throw new CiError('迁移目录不存在：packages/backend/migrations', EXIT.PREREQ);
  }
  const names = readdirSync(sourceDir)
    .filter((name) => name.endsWith('.sql'))
    .sort((left, right) => left.localeCompare(right));
  if (names.length === 0) {
    throw new CiError('迁移目录为空：packages/backend/migrations', EXIT.FAILED);
  }
  const files = names.map((name) => {
    const match = MIGRATION_FILE_PATTERN.exec(name);
    if (!match) {
      throw new CiError(`迁移文件名不符合 NNNN_<slug>.sql：${name}`, EXIT.FAILED);
    }
    const content = readFileSync(join(sourceDir, name));
    return {
      version: match[1],
      name,
      sha256: hashText(content),
      sizeBytes: content.length,
    };
  });
  const versions = files.map((file) => file.version);
  if (new Set(versions).size !== versions.length) {
    throw new CiError('迁移版本号重复', EXIT.FAILED);
  }
  const aggregateSource = files.map((file) => `${file.sha256}  ${file.name}`).join('\n');
  const manifest = {
    schemaVersion: 1,
    releaseId,
    commit,
    generatedAt: builtAt,
    directory: 'migrations',
    count: files.length,
    latestVersion: files.at(-1).version,
    aggregateSha256: hashText(aggregateSource),
    files,
  };

  const packageRoot = join(stagingDir, 'migrations-pkg');
  const migrationsDir = join(packageRoot, 'migrations');
  mkdirSync(migrationsDir, { recursive: true });
  for (const file of files) {
    copyFileSync(join(sourceDir, file.name), join(migrationsDir, file.name));
  }
  writeJsonFile(join(packageRoot, 'migrations-manifest.json'), manifest);

  const fileName = `migrations-${releaseId}.tar.gz`;
  const outputPath = join(stagingDir, fileName);
  await runStep(
    steps,
    {
      name: 'migrations-package',
      label: '迁移包',
      timeoutMs: STEP_TIMEOUT_MS.package,
      deadlineAtMs,
      command: 'tar',
      args: [
        '-czf',
        outputPath,
        '--sort=name',
        '--mtime=@0',
        '--owner=0',
        '--group=0',
        '--numeric-owner',
        '-C',
        packageRoot,
        '.',
      ],
    },
    logsDir,
  );
  rmSync(packageRoot, { recursive: true, force: true });
  return { fileName, outputPath, manifest };
}

/**
 * 构建站点并打包。
 *
 * @param {Object} options 构建参数。
 * @param {string} options.stagingDir staging 目录。
 * @param {string} options.logsDir 日志目录。
 * @param {Array<Object>} options.steps 步骤耗时记录。
 * @param {string} options.releaseId release-id。
 * @param {string|null} options.assetBaseUrl 站点资源基址；只注入站点构建的
 *   `VITE_ASSET_BASE_URL`，不写入公开的构建元数据。
 * @param {number} options.deadlineAtMs bundle 总预算截止时间戳。
 * @returns {Promise<{fileName: string, outputPath: string, metadata: Object}>} 站点包元数据。
 * @throws {CiError} 站点构建失败、产物缺失或打包失败时抛出。
 */
export async function buildSitePackage({
  stagingDir,
  logsDir,
  steps,
  releaseId,
  assetBaseUrl,
  deadlineAtMs,
}) {
  await runStep(
    steps,
    {
      name: 'site-build',
      label: '站点生产构建',
      timeoutMs: STEP_TIMEOUT_MS.siteBuild,
      deadlineAtMs,
      command: 'pnpm',
      args: ['--filter', 'web', 'build'],
      env: { VITE_ASSET_BASE_URL: assetBaseUrl ?? '' },
    },
    logsDir,
  );

  const distDir = join(REPO_ROOT, 'apps', 'web', 'dist');
  for (const required of ['index.html', 'sw.js', 'manifest.webmanifest']) {
    if (!existsSync(join(distDir, required))) {
      throw new CiError(`站点构建产物缺少 ${required}：apps/web/dist`, EXIT.FAILED);
    }
  }
  const stats = walkDirectory(distDir);
  if (stats.files === 0 || stats.bytes === 0) {
    throw new CiError('站点构建产物为空：apps/web/dist', EXIT.FAILED);
  }
  const metadata = {
    indexSha256: hashText(readFileSync(join(distDir, 'index.html'))),
    swSha256: hashText(readFileSync(join(distDir, 'sw.js'))),
    manifestSha256: hashText(readFileSync(join(distDir, 'manifest.webmanifest'))),
    fileCount: stats.files,
    assetFileCount: stats.assetFiles,
    bytes: stats.bytes,
    assetBytes: stats.assetBytes,
  };

  const fileName = `site-${releaseId}.tar.gz`;
  const outputPath = join(stagingDir, fileName);
  await runStep(
    steps,
    {
      name: 'site-package',
      label: '站点包',
      timeoutMs: STEP_TIMEOUT_MS.package,
      deadlineAtMs,
      command: 'tar',
      args: [
        '-czf',
        outputPath,
        '--sort=name',
        '--mtime=@0',
        '--owner=0',
        '--group=0',
        '--numeric-owner',
        '-C',
        distDir,
        '.',
      ],
    },
    logsDir,
  );
  return { fileName, outputPath, metadata };
}

/**
 * 构建 API/Worker 镜像并保存。
 *
 * @param {Object} options 构建参数。
 * @param {string} options.stagingDir staging 目录。
 * @param {string} options.logsDir 日志目录。
 * @param {Array<Object>} options.steps 步骤耗时记录。
 * @param {string} options.releaseId release-id。
 * @param {string} options.contextDir 裁剪后的构建上下文。
 * @param {number} options.deadlineAtMs bundle 总预算截止时间戳。
 * @returns {Promise<Object>} 镜像文件与镜像 ID 元数据。
 * @throws {CiError} 构建、inspect 或保存失败时抛出。
 */
export async function buildAppImages({
  stagingDir,
  logsDir,
  steps,
  releaseId,
  contextDir,
  deadlineAtMs,
}) {
  await runStep(
    steps,
    {
      name: 'app-images-build',
      label: 'API/Worker 镜像构建',
      timeoutMs: STEP_TIMEOUT_MS.imageBuild,
      deadlineAtMs,
      command: 'bash',
      args: [
        'infra/scripts/build-images.sh',
        '--build',
        '--tag',
        releaseId,
        '--context',
        contextDir,
        ...mirrorBuildArgs(),
      ],
    },
    logsDir,
  );
  const inspect = (image) => {
    const imageId = runCapture('docker', ['image', 'inspect', image, '--format', '{{.Id}}']);
    const sizeBytes = Number(
      runCapture('docker', ['image', 'inspect', image, '--format', '{{.Size}}']),
    );
    return { image, imageId, sizeBytes };
  };
  const api = inspect(`guiwei/api:${releaseId}`);
  const worker = inspect(`guiwei/worker:${releaseId}`);
  const fileName = `app-${releaseId}.tar.gz`;
  const outputPath = join(stagingDir, fileName);
  await saveImages(
    steps,
    {
      name: 'app-images-save',
      label: 'API/Worker 镜像保存',
      images: [`guiwei/api:${releaseId}`, `guiwei/worker:${releaseId}`],
      outputPath,
      timeoutMs: STEP_TIMEOUT_MS.imageSave,
      deadlineAtMs,
    },
    logsDir,
  );
  return {
    fileName,
    outputPath,
    api,
    worker,
    dockerfiles: ['infra/docker/Dockerfile.api', 'infra/docker/Dockerfile.worker'],
  };
}

/**
 * 构建 renderer 镜像并保存。
 *
 * @param {Object} options 构建参数。
 * @param {string} options.stagingDir staging 目录。
 * @param {string} options.logsDir 日志目录。
 * @param {Array<Object>} options.steps 步骤耗时记录。
 * @param {string} options.releaseId release-id。
 * @param {string} options.contextDir 裁剪后的构建上下文。
 * @param {number} options.deadlineAtMs bundle 总预算截止时间戳。
 * @returns {Promise<Object>} 镜像文件与镜像 ID 元数据。
 * @throws {CiError} 构建、inspect 或保存失败时抛出。
 */
export async function buildRendererImage({
  stagingDir,
  logsDir,
  steps,
  releaseId,
  contextDir,
  deadlineAtMs,
}) {
  await runStep(
    steps,
    {
      name: 'renderer-image-build',
      label: 'renderer 镜像构建',
      timeoutMs: STEP_TIMEOUT_MS.rendererBuild,
      deadlineAtMs,
      command: 'docker',
      args: [
        'build',
        '-f',
        join(REPO_ROOT, 'apps/renderer/Dockerfile'),
        '-t',
        `guiwei/renderer:${releaseId}`,
        '--build-arg',
        `NODE_IMAGE=${BASE_IMAGE_REFERENCE}`,
        ...mirrorBuildArgs(),
        contextDir,
      ],
    },
    logsDir,
  );
  const image = `guiwei/renderer:${releaseId}`;
  const imageId = runCapture('docker', ['image', 'inspect', image, '--format', '{{.Id}}']);
  const sizeBytes = Number(
    runCapture('docker', ['image', 'inspect', image, '--format', '{{.Size}}']),
  );
  const fileName = `renderer-${releaseId}.tar.gz`;
  const outputPath = join(stagingDir, fileName);
  await saveImages(
    steps,
    {
      name: 'renderer-image-save',
      label: 'renderer 镜像保存',
      images: [image],
      outputPath,
      timeoutMs: STEP_TIMEOUT_MS.imageSave,
      deadlineAtMs,
    },
    logsDir,
  );
  return {
    fileName,
    outputPath,
    image: { image, imageId, sizeBytes },
    dockerfile: 'apps/renderer/Dockerfile',
  };
}
