#!/usr/bin/env node
/**
 * OpenAPI 生成物与 qa 全量权限矩阵的对齐报告。
 *
 * 用途：contracts 的端点注册表补齐过程中，随时检查「§7 写端点是否已全部登记 OpenAPI」
 * 与「OpenAPI 是否出现矩阵未覆盖的写端点」。当前 OpenAPI 尚未覆盖业务端点时，
 * 输出的是待收敛清单而不是失败（`--strict` 才以差异作为非零退出）。
 *
 * 用法：
 *   node tests/security/reconcile-openapi.mjs             # 人类可读报告
 *   node tests/security/reconcile-openapi.mjs --json      # 机器可读（JSON）
 *   node tests/security/reconcile-openapi.mjs --strict    # 差异非 0 时退出码 1（CI/门禁用）
 *   node tests/security/reconcile-openapi.mjs --openapi path/to/openapi.json
 *
 * Node 24 原生类型剥离：直接导入 tests/security/*.ts，无需构建步骤。
 */

const roleMatrix = await import('./role-matrix.ts');
const behaviorCases = await import('./behavior-cases.ts');

const args = process.argv.slice(2);
let jsonOutput = false;
let strict = false;
let openapiPath;

for (let index = 0; index < args.length; index += 1) {
  const argument = args[index];
  if (argument === '--json') jsonOutput = true;
  else if (argument === '--strict') strict = true;
  else if (argument === '--openapi') {
    openapiPath = args[index + 1];
    index += 1;
    if (!openapiPath) {
      console.error('--openapi 需要文件路径');
      process.exit(2);
    }
  } else if (argument === '--help' || argument === '-h') {
    console.log(
      '用法：node tests/security/reconcile-openapi.mjs [--json] [--strict] [--openapi <path>]',
    );
    process.exit(0);
  } else {
    console.error(`未知参数：${argument}`);
    process.exit(2);
  }
}

let document;
try {
  document = openapiPath
    ? roleMatrix.loadOpenApiDocument(openapiPath)
    : roleMatrix.loadOpenApiDocument();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}

const report = roleMatrix.reconcileWithOpenApi(document);

if (jsonOutput) {
  // 输出完整报告（含端点/元数据差异清单全文），供脚本/CI 消费。
  const payload = {
    ...report,
    missingFromOpenApi: report.missingFromOpenApi.map((entry) => ({
      module: entry.module,
      method: entry.method,
      path: entry.path,
      permission: entry.permission,
      requiresIdempotency: entry.requiresIdempotency,
      requiresIfMatch: entry.requiresIfMatch,
      phase: entry.phase ?? 'p0',
    })),
    matrixCoverage: roleMatrix.summarizeCoverage(),
    behaviorSkeleton: behaviorCases.summarizeBehaviorSkeleton(),
  };
  console.log(JSON.stringify(payload, null, 2));
} else {
  console.log('===== 权限矩阵 ↔ OpenAPI 对齐（端点 + 元数据） =====');
  console.log(roleMatrix.formatReconcileReport(report));
  const coverage = roleMatrix.summarizeCoverage();
  console.log(
    `矩阵统计：模块 ${Object.keys(coverage.byModule).length} 个；幂等必填 ${coverage.idempotencyRequired}；` +
      `If-Match 必填 ${coverage.ifMatchRequired}；P1 边界 ${coverage.p1Boundary}。`,
  );
}

const differences =
  report.missingFromOpenApi.length + report.unregisteredInMatrix.length + report.metadataMismatches.length;
if (strict && differences > 0) {
  console.error(
    `--strict：存在 ${differences} 处差异（端点 ${report.missingFromOpenApi.length + report.unregisteredInMatrix.length}、` +
      `元数据 ${report.metadataMismatches.length}；待 contracts 端点注册表/扩展字段收敛）。`,
  );
  process.exit(1);
}

// 默认成功：差异属于 contracts 进行中的预期状态，由 --strict 决定是否作为门禁失败。
process.exit(0);
