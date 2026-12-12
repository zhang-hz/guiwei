#!/usr/bin/env node
/**
 * minimal seed 发布资产的构建原语：渲染种子 SQL、生成清单并打包为确定性归档。
 *
 * 职责：从工作区构建产物读取系统种子定义（`@guiwei/backend` 的 seed 模块），调用
 * `renderMinimalSeedSql` 生成事务化、幂等的 seed SQL，写入 `seed-pkg/seed/` 后打包为
 * `seed-<release-id>.tar.gz`。归档只含 `seed/minimal-seed.sql` 与 `seed/seed-manifest.json`，
 * 供 `ops deploy --fresh-db` 在目标主机用 psql 执行，不要求目标主机有 Node 运行时。
 *
 * 边界：不连接数据库、不执行 SQL、不读取 secrets、不构建镜像/站点；不生成
 * `SHA256SUMS`/`build-info.json`（由入口汇总）。
 *
 * 依赖方向：Node 内置模块、`release-common.mjs`、`release-stage.mjs` 与工作区构建产物
 * `packages/backend/dist/seed/*.js`；`release-build.mjs` 依赖本文件，禁止反向依赖入口。
 *
 * 关键不变量：
 * - 种子数据来源只能是后端种子定义（不手工复制数据），SQL 渲染走同一 `renderMinimalSeedSql`；
 * - 归档内容固定为两个文件，路径不得越界；清单记录 level/counts/SQL 摘要；
 * - 打包参数固定（排序、mtime=0、owner/group=0），同一输入产生相同归档字节；
 * - 种子必须在工作区构建之后生成；构建产物缺失按前置缺失退出 4，不静默空跑。
 */

import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { CiError, EXIT, REPO_ROOT, hashFile, hashText } from './release-common.mjs';
import { runStep } from './release-stage.mjs';

/** seed 归档内的顶层目录名。 */
const ARCHIVE_ROOT = 'seed';

/** 种子档位：fresh 部署只允许 minimal。 */
const SEED_LEVEL = 'minimal';

/** 种子模块相对仓库根的路径；必须由工作区构建产出。 */
const SQL_MODULE = 'packages/backend/dist/seed/sql.js';
const DATA_MODULE = 'packages/backend/dist/seed/system-data.js';

/**
 * 读取后端种子定义并渲染 minimal seed SQL。
 *
 * @returns {Promise<{sql: string, counts: {categories: number, catalogProducts: number, barcodes: number}, sha256: string}>} 渲染结果。
 * @throws {CiError} 工作区构建产物缺失或渲染模块不提供预期导出时抛出（退出码 4）。
 */
async function renderSeedSql() {
  const sqlPath = join(REPO_ROOT, SQL_MODULE);
  const dataPath = join(REPO_ROOT, DATA_MODULE);
  if (!existsSync(sqlPath) || !existsSync(dataPath)) {
    throw new CiError(
      `种子构建产物缺失：${SQL_MODULE} / ${DATA_MODULE}（ops ci 先执行工作区构建）`,
      EXIT.PREREQ,
    );
  }
  const sqlModule = await import(pathToFileURL(sqlPath).href);
  const dataModule = await import(pathToFileURL(dataPath).href);
  if (typeof sqlModule.renderMinimalSeedSql !== 'function') {
    throw new CiError('种子模块缺少 renderMinimalSeedSql 导出', EXIT.PREREQ);
  }
  if (typeof dataModule.readSystemCategorySeeds !== 'function' || !Array.isArray(dataModule.SYSTEM_CATALOG_PRODUCT_SEEDS)) {
    throw new CiError('种子模块缺少分类/商品种子定义导出', EXIT.PREREQ);
  }
  const categories = await dataModule.readSystemCategorySeeds();
  const products = dataModule.SYSTEM_CATALOG_PRODUCT_SEEDS;
  const result = sqlModule.renderMinimalSeedSql({ categories, products });
  if (typeof result.sql !== 'string' || result.sql.length === 0) {
    throw new CiError('种子 SQL 渲染为空', EXIT.FAILED);
  }
  if (!['categories', 'catalogProducts', 'barcodes'].every((key) => Number.isInteger(result.counts?.[key]))) {
    throw new CiError('种子渲染结果缺少计数', EXIT.FAILED);
  }
  if (hashText(result.sql) !== result.sha256) {
    throw new CiError('种子 SQL 摘要与渲染结果不一致', EXIT.FAILED);
  }
  return result;
}

/**
 * 构建 minimal seed 归档并返回构建元数据。
 *
 * @param {Object} options 构建参数。
 * @param {string} options.stagingDir staging 目录。
 * @param {string} options.logsDir 步骤日志目录。
 * @param {Array<Object>} options.steps 步骤耗时记录（原地追加）。
 * @param {string} options.releaseId release-id。
 * @param {string} options.commit HEAD commit。
 * @param {number} options.deadlineAtMs bundle 总预算截止时间戳。
 * @returns {Promise<{fileName: string, outputPath: string, metadata: Object}>} 归档与元数据。
 * @throws {CiError} 渲染/写入/打包失败或归档为空时抛出。
 */
export async function buildSeedPackage({
  stagingDir,
  logsDir,
  steps,
  releaseId,
  commit,
  deadlineAtMs,
}) {
  const rendered = await renderSeedSql();
  const manifest = {
    schemaVersion: 1,
    releaseId,
    commit,
    level: SEED_LEVEL,
    counts: rendered.counts,
    sqlSha256: rendered.sha256,
    sqlBytes: Buffer.byteLength(rendered.sql, 'utf8'),
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;

  const packageRoot = join(stagingDir, 'seed-pkg');
  const seedDir = join(packageRoot, ARCHIVE_ROOT);
  mkdirSync(seedDir, { recursive: true });
  const sqlFile = join(seedDir, 'minimal-seed.sql');
  const manifestFile = join(seedDir, 'seed-manifest.json');
  writeFileSyncUtf8(sqlFile, rendered.sql);
  writeFileSyncUtf8(manifestFile, manifestText);

  const fileName = `seed-${releaseId}.tar.gz`;
  const outputPath = join(stagingDir, fileName);
  await runStep(
    steps,
    {
      name: 'seed-package',
      label: 'minimal seed 包',
      timeoutMs: 120_000,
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
  const sizeBytes = statSync(outputPath).size;
  if (sizeBytes === 0) throw new CiError(`seed 归档为空：${fileName}`, EXIT.FAILED);
  await hashFile(outputPath); // 归档落盘后必须可读；摘要由入口统一计算并写入 SHA256SUMS。
  rmSync(packageRoot, { recursive: true, force: true });
  return {
    fileName,
    outputPath,
    metadata: {
      file: fileName,
      level: SEED_LEVEL,
      counts: rendered.counts,
      sqlSha256: rendered.sha256,
      sqlBytes: Buffer.byteLength(rendered.sql, 'utf8'),
      manifestSha256: hashText(manifestText),
      sourceModules: [SQL_MODULE, DATA_MODULE],
    },
  };
}

/**
 * 写入 UTF-8 文本文件。
 *
 * @param {string} path 目标路径。
 * @param {string} content 文本内容。
 * @throws {CiError} 写入失败时抛出。
 */
function writeFileSyncUtf8(path, content) {
  try {
    writeFileSync(path, content, 'utf8');
  } catch (error) {
    throw new CiError(`写入种子文件失败：${path}（${error?.message ?? error}）`, EXIT.FAILED);
  }
}

export { renderSeedSql };
