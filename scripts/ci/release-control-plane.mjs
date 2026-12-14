#!/usr/bin/env node
/**
 * 宿主控制面发布产物的构建原语：选择控制面文件、生成清单并打包为确定性归档。
 *
 * 职责：把仓库内已定义的宿主控制面文件（`infra/prod/scripts/`、`infra/prod/systemd/`、
 * compose 文件、非密钥 env 模板，以及对账/补码 SQL）收集为
 * `control-plane-<release-id>.tar.gz`，
 * 归档内包含 `control-plane/manifest.json` 与按安装路径排列的文件副本；清单记录每个文件的
 * 安装路径、种类、权限、大小与 SHA-256，以及控制面契约版本与能力标记，供构建侧写入
 * `build-info.json`、部署侧预检与安装校验。
 *
 * 边界：不运行测试、不构建镜像/站点/迁移包、不读取 secrets、不写入主机；不打包
 * `infra/prod/tests/`、`docs` 或任何本地路径/构建产物；
 * 不生成 `SHA256SUMS`/`build-info.json`（由入口汇总）。
 *
 * 依赖方向：Node 内置模块与 `release-common.mjs`/`release-stage.mjs`；`release-build.mjs`
 * 依赖本文件，禁止本文件反向依赖入口或部署脚本。
 *
 * 关键不变量：
 * - 文件集合由固定白名单决定并按安装路径排序，权限按种类固定（脚本 0755，其余 0644，SQL 0644）；
 * - `scripts/db/reconcile/*.sql` 与 `scripts/db/repair/*.sql` 安装到 `app/infra/prod/sql/{reconcile,repair}/`，
 *   供 `ops doctor`/`ops drill`/`ops restore` 在安装态执行对账、`ops labels-backfill` 补码、
 *   `ops db-repair` 修复既有漂移；
 * - 清单不含时间戳与构建机路径；同一 commit 的清单内容稳定，构建时间只进 build-info；
 * - `revision` 单调递增；安装器拒绝更低 revision，允许更高 revision 移除已发布能力；
 *   同一 revision 仍要求能力集合不缩减；
 * - 归档使用 `--sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner` 与 `gzip -n`，
 *   保证同一输入在同类工具链上字节稳定；
 * - 归档只包含普通文件，任何越界路径、额外文件或清单不一致都由部署预检拒绝。
 */

import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';

import {
  CiError,
  EXIT,
  REPO_ROOT,
  hashFile,
  hashText,
  writeJsonFile,
} from './release-common.mjs';
import { runStep } from './release-stage.mjs';

/** 控制面归档内的顶层目录名；与安装根目录相对路径组合后写入清单。 */
const ARCHIVE_ROOT = 'control-plane';

/** 宿主安装根目录下的控制面根路径；清单中的 `path` 以此开头。 */
const INSTALL_ROOT = 'app';

/** compose 文件：部署链直接从安装目录加载，必须随控制面一起发布。 */
const COMPOSE_FILES = ['infra/prod/docker-compose.yml', 'infra/prod/docker-compose.renderer.yml'];

/** 非密钥 env 模板与示例：主机初始化时复制填写，不包含任何凭据。 */
const TEMPLATE_FILES = [
  'infra/prod/env.template',
  'infra/prod/prod-vps.env.example',
  'infra/prod/backup-oss.env.example',
  'infra/prod/ossutilconfig.example',
  'infra/prod/ops-env-values.sh.example',
];

/** 控制面契约版本：新增/改变控制面安装契约时递增，安装器据此拒绝降级。 */
export const CONTROL_PLANE_REVISION = 5;

/** 控制面能力标记：安装器与回滚守卫逐项比较；revision 提升时允许移除旧能力。 */
export const CONTROL_PLANE_CAPABILITIES = Object.freeze([
  'control-plane-installed-state',
  'rollback-control-plane-guard',
  'bundle-release-fetch',
  'bundle-db-sql',
  'bundle-data-repair',
]);

/** 文件种类到安装权限的固定映射；部署侧只接受这组权限。 */
const KIND_MODES = Object.freeze({
  script: '0755',
  systemd: '0644',
  compose: '0644',
  template: '0644',
  sql: '0644',
});

/** 对账/补码 SQL 来源与安装路径：安装态执行面按此固定解析，不允许主机另取。 */
const SQL_DIRECTORIES = Object.freeze([
  {
    repoDir: 'scripts/db/reconcile',
    installDir: 'infra/prod/sql/reconcile',
    pattern: /^[0-9]{2}[a-z]?_[a-z0-9_]+\.sql$/u,
  },
  {
    repoDir: 'scripts/db/repair',
    installDir: 'infra/prod/sql/repair',
    pattern: /^[a-z0-9_]+\.sql$/u,
  },
]);

/** 按 UTF-16 代码单元比较字符串，保证清单顺序不依赖构建机 locale。 */
function compareCodeUnits(left, right) {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** 控制面文件的所有者；安装在目标主机上必须为 root:root。 */
const KIND_OWNER = 'root:root';

/** 脚本与单元文件名允许字符；阻止隐藏文件、备份文件与路径穿越。 */
const SCRIPT_NAME_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]*\.(?:sh|py)$/u;
const UNIT_NAME_PATTERN = /^guiwei-[A-Za-z0-9][A-Za-z0-9._-]*$/u;

/**
 * 读取目录下匹配的普通文件名并排序。
 *
 * @param {string} directory 仓库内绝对目录。
 * @param {RegExp} pattern 文件名模式。
 * @returns {string[]} 排序后的文件名。
 * @throws {CiError} 目录不存在时抛出（退出码 4）。
 */
function listControlFiles(directory, pattern) {
  if (!existsSync(directory)) {
    throw new CiError(`控制面来源目录不存在：${directory.replace(REPO_ROOT, '<repo>')}`, EXIT.PREREQ);
  }
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && pattern.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

/**
 * 收集控制面文件清单。
 *
 * 白名单是发布边界的唯一来源：新增控制面文件必须落在脚本/单元/compose/模板四类中，
 * 否则不会被发布；测试与旧 CI hook 不属于主机运行资产。
 *
 * @param {string} [repoRoot] 仓库根目录，默认由构建入口提供。
 * @returns {Array<{repoPath: string, installPath: string, kind: string, mode: string, sourcePath: string}>} 排序后的文件。
 * @throws {CiError} 必需目录或文件缺失时抛出（退出码 4）。
 */
export function collectControlPlaneFiles(repoRoot = REPO_ROOT) {
  const files = [];
  const add = (repoPath, kind, installPathOverride = null) => {
    const sourcePath = join(repoRoot, repoPath);
    if (!existsSync(sourcePath) || !statSync(sourcePath).isFile()) {
      throw new CiError(`控制面来源文件缺失：${repoPath}`, EXIT.PREREQ);
    }
    files.push({
      repoPath,
      installPath: installPathOverride ?? `${INSTALL_ROOT}/${repoPath}`,
      kind,
      mode: KIND_MODES[kind],
      sourcePath,
    });
  };

  const scriptsDir = join(repoRoot, 'infra', 'prod', 'scripts');
  for (const name of listControlFiles(scriptsDir, SCRIPT_NAME_PATTERN)) {
    add(`infra/prod/scripts/${name}`, 'script');
  }
  const systemdDir = join(repoRoot, 'infra', 'prod', 'systemd');
  for (const name of listControlFiles(systemdDir, UNIT_NAME_PATTERN)) {
    add(`infra/prod/systemd/${name}`, 'systemd');
  }
  for (const repoPath of COMPOSE_FILES) add(repoPath, 'compose');
  for (const repoPath of TEMPLATE_FILES) add(repoPath, 'template');
  // 对账/补码 SQL：安装路径与仓库路径不同，固定映射到安装态 sql/{reconcile,repair}/。
  for (const directory of SQL_DIRECTORIES) {
    const sourceDir = join(repoRoot, directory.repoDir);
    for (const name of listControlFiles(sourceDir, directory.pattern)) {
      add(`${directory.repoDir}/${name}`, 'sql', `${INSTALL_ROOT}/${directory.installDir}/${name}`);
    }
  }

  files.sort((left, right) => compareCodeUnits(left.installPath, right.installPath));
  for (let index = 1; index < files.length; index += 1) {
    if (files[index - 1].installPath === files[index].installPath) {
      throw new CiError(`控制面安装路径重复：${files[index].installPath}`, EXIT.FAILED);
    }
  }
  return files;
}

/**
 * 生成控制面清单对象；内容不含时间戳，排序固定。
 *
 * @param {Object} options 参数。
 * @param {string} options.releaseId 已校验的 release-id。
 * @param {string} options.commit HEAD commit。
 * @param {Array<{repoPath: string, installPath: string, kind: string, mode: string, sourcePath: string}>} options.files 文件清单。
 * @returns {{manifest: Object, manifestText: string, aggregateSha256: string, counts: Record<string, number>, sourceBytes: number}} 清单与聚合信息。
 * @throws {CiError} 文件为空或大小为 0 时抛出。
 */
export function buildControlPlaneManifest({ releaseId, commit, files }) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new CiError('控制面文件集合为空', EXIT.FAILED);
  }
  const counts = { script: 0, systemd: 0, compose: 0, template: 0, sql: 0 };
  const entries = [];
  let sourceBytes = 0;
  for (const file of files) {
    const sizeBytes = statSync(file.sourcePath).size;
    if (sizeBytes <= 0) {
      throw new CiError(`控制面文件为空：${file.repoPath}`, EXIT.FAILED);
    }
    const sha256 = hashText(readFileSync(file.sourcePath, 'utf8'));
    counts[file.kind] += 1;
    sourceBytes += sizeBytes;
    entries.push({
      path: file.installPath,
      kind: file.kind,
      mode: file.mode,
      sizeBytes,
      sha256,
    });
  }
  entries.sort((left, right) => compareCodeUnits(left.path, right.path));
  const manifest = {
    schemaVersion: 1,
    releaseId,
    commit,
    revision: CONTROL_PLANE_REVISION,
    capabilities: [...CONTROL_PLANE_CAPABILITIES],
    root: INSTALL_ROOT,
    owner: KIND_OWNER,
    counts,
    files: entries,
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const aggregateSha256 = hashText(
    `${entries.map((entry) => `${entry.sha256}  ${entry.path}`).join('\n')}\n`,
  );
  return { manifest, manifestText, aggregateSha256, counts, sourceBytes };
}

/**
 * 构建控制面归档并返回构建元数据。
 *
 * @param {Object} options 构建参数。
 * @param {string} options.stagingDir staging 目录。
 * @param {string} options.logsDir 步骤日志目录。
 * @param {Array<Object>} options.steps 步骤耗时记录（原地追加）。
 * @param {string} options.releaseId release-id。
 * @param {string} options.commit HEAD commit。
 * @param {number} options.deadlineAtMs bundle 总预算截止时间戳。
 * @returns {Promise<{fileName: string, outputPath: string, manifest: Object, metadata: Object}>} 归档与元数据。
 * @throws {CiError} 文件缺失、复制失败或打包失败时抛出。
 */
export async function buildControlPlanePackage({
  stagingDir,
  logsDir,
  steps,
  releaseId,
  commit,
  deadlineAtMs,
}) {
  const files = collectControlPlaneFiles();
  const { manifest, manifestText, aggregateSha256, counts, sourceBytes } = buildControlPlaneManifest({
    releaseId,
    commit,
    files,
  });

  const packageRoot = join(stagingDir, 'control-plane-pkg');
  const archiveRoot = join(packageRoot, ARCHIVE_ROOT);
  for (const file of files) {
    const target = join(archiveRoot, file.installPath);
    mkdirSync(join(target, '..'), { recursive: true });
    copyFileSync(file.sourcePath, target);
    chmodSync(target, Number.parseInt(file.mode, 8));
  }
  writeJsonFile(join(archiveRoot, 'manifest.json'), manifest);

  const fileName = `control-plane-${releaseId}.tar.gz`;
  const outputPath = join(stagingDir, fileName);
  await runStep(
    steps,
    {
      name: 'control-plane-package',
      label: '控制面包',
      timeoutMs: 120_000,
      deadlineAtMs,
      command: 'bash',
      args: [
        '-c',
        'set -euo pipefail; tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner ' +
          '-C "$1" -cf - . | gzip -n -9 > "$2"',
        'guiwei-control-plane-package',
        packageRoot,
        outputPath,
      ],
    },
    logsDir,
  );
  const sizeBytes = statSync(outputPath).size;
  if (sizeBytes === 0) throw new CiError(`控制面归档为空：${fileName}`, EXIT.FAILED);
  await hashFile(outputPath); // 归档落盘后必须可读；摘要由入口统一计算并写入 SHA256SUMS。
  return {
    fileName,
    outputPath,
    manifest,
    metadata: {
      file: fileName,
      fileCount: files.length,
      sourceBytes,
      manifestSha256: hashText(manifestText),
      aggregateSha256,
      counts,
      revision: CONTROL_PLANE_REVISION,
      capabilities: [...CONTROL_PLANE_CAPABILITIES],
      modes: KIND_MODES,
      owner: KIND_OWNER,
    },
  };
}
