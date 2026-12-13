#!/usr/bin/env node
/**
 * `db` 适配器：一次性 PostgreSQL 上的空库迁移、旧 schema 兼容与后端集成测试。
 *
 * 职责：先构建工作区（集成测试依赖 `@guiwei/backend` 等构建产物），再交给
 * `scripts/ci/db-session.mjs` 完成一次性 PostgreSQL 生命周期、空库迁移与 `pnpm -w test:integration`。
 *
 * 边界：不连接开发库或公网库，不操作既有 compose 项目/卷，不修改迁移或测试断言；
 * 不把集成测试拆成包级命令；容器、一次性数据卷与临时目录由会话脚本在 `finally`/信号路径清理。
 *
 * 依赖方向：只声明命令与元数据；一次性数据库编排位于 `scripts/ci/db-session.mjs`；
 * 不导入入口、注册表或业务源码。
 *
 * 关键不变量：
 * - `pnpm -w build` 必须在集成测试前完成，构建失败时不启动数据库；
 * - 库名、宿主地址与端口满足测试安全护栏（仅 `127.0.0.1:5432`、库名含 `test`）；
 * - 失败原样上报；precondition 失败以退出码 4 记录，不产生假通过；
 * - 容器清理结果必须为 absent，否则即使测试通过也按失败处理。
 */

import { fileURLToPath } from 'node:url';

/** 单次运行数据库会话脚本；与适配器同属编排层。 */
const DB_SESSION_SCRIPT = fileURLToPath(new URL('../db-session.mjs', import.meta.url));

/**
 * db 适配器定义。
 *
 * 用途：为 `db` profile 提供真实数据库链路门禁；由注册表登记并由运行控制层串行执行两个步骤。
 *
 * @remarks
 * - `buildPlan(context)` 消费 `context.runId`，把它作为一次性容器名与清理核对的唯一标识；
 * - 返回「构建工作区 → 数据库会话」两个步骤；构建失败时数据库会话不会启动；
 * - 数据库会话负责迁移、集成测试与资源清理，失败/超时由运行控制层记录为适配器失败；
 * - `analyze(logText)` 解析迁移版本数、集成测试计数与清理状态；解析不到时返回空对象。
 *
 * @type {import('../registry.mjs').AdapterDefinition}
 */
export default {
  id: 'db',
  title: '数据库集成',
  summary: '一次性 PostgreSQL、空库迁移与幂等复跑、结构快照与不变量对账、后端集成测试与容器清理。',
  status: 'ready',
  timeoutMs: 900_000,
  scopeSupport: false,
  resources: ['db'],
  logFileName: 'db.log',
  commands: [
    'pnpm -w build',
    '一次性 PostgreSQL（当次 run 唯一容器，127.0.0.1:5432）',
    '空库迁移 + 幂等复跑（@guiwei/backend applyMigrations）',
    'schema-export --check（结构快照与提交的 schema.generated.md 一致）',
    'reconcile（7 条不变量（13 个只读 SQL），要求全 0）',
    'pnpm -w test:integration（DATABASE_URL 仅指向一次性库）',
    'docker rm -f <一次性容器> + docker volume rm <一次性卷> + 无残留校验',
  ],
  prerequisites: [
    '本机 Docker 与可用的 pgvector/pgvector:pg16 镜像（缺失时尝试拉取）',
    '127.0.0.1:5432 未被占用（测试安全护栏固定端口）',
  ],
  notes: [
    '数据库与容器日志属于当次 run，结束后删除；不连接开发或公网数据库。',
    '宿主端口固定 5432 是测试安全护栏的结果；端口占用时 precondition 失败，不改连既有数据库。',
    '镜像包含 pgvector，覆盖 0011 embedding 迁移；镜像缺失且无法拉取时 precondition 失败，不伪造结果。',
  ],
  /**
   * 生成数据库集成步骤。
   *
   * @param {import('../registry.mjs').AdapterContext} context 运行上下文（使用 `runId`）。
   * @returns {import('../registry.mjs').AdapterPlan} 构建与数据库会话步骤。
   */
  buildPlan(context) {
    return {
      steps: [
        {
          label: '构建工作区（集成测试前置）',
          command: 'pnpm',
          args: ['-w', 'build'],
        },
        {
          label: '一次性 PostgreSQL：迁移 + 集成测试 + 清理',
          command: process.execPath,
          args: [DB_SESSION_SCRIPT],
          env: { OPS_TEST_RUN_ID: context.runId },
        },
      ],
    };
  },
  /**
   * 解析数据库会话日志中的迁移/测试/清理计数。
   *
   * @param {string} logText 适配器日志文本。
   * @returns {Record<string, number>} 指标；解析失败时为空对象。
   */
  analyze(logText) {
    const value = (pattern) => [...logText.matchAll(pattern)].at(-1)?.[1];
    const applied = value(/\[db-session\] 迁移完成：applied=(\d+)/g);
    const recorded = value(/\[db-session\] 迁移完成：applied=\d+ alreadyApplied=\d+ recorded=(\d+)/g);
    const testSummary = value(/(?:^|\n)\s*Tests\s+([^\n]+)/g);
    const fileSummary = value(/(?:^|\n)\s*Test Files\s+([^\n]+)/g);
    const countKeyword = (summary, keyword) => {
      if (!summary) return 0;
      const match = summary.match(new RegExp(`(\\d+)\\s+${keyword}`));
      return match ? Number(match[1]) : 0;
    };
    const metrics = {};
    if (applied !== undefined) metrics.migrationsApplied = Number(applied);
    if (recorded !== undefined) metrics.migrationVersions = Number(recorded);
    if (testSummary) {
      metrics.testsPassed = countKeyword(testSummary, 'passed');
      metrics.testsFailed = countKeyword(testSummary, 'failed');
    }
    if (fileSummary) {
      metrics.testFilesPassed = countKeyword(fileSummary, 'passed');
      metrics.testFilesFailed = countKeyword(fileSummary, 'failed');
    }
    metrics.containerRemoved = /清理结果：container=absent/u.test(logText) ? 1 : 0;
    return metrics;
  },
};
