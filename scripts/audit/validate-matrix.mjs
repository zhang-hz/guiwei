#!/usr/bin/env node
/**
 * 功能矩阵校验器。
 *
 * 职责：校验矩阵行的归属、状态、覆盖与证据可解析性。
 * - 证据从字段字符串中取第一个 `path:line`（允许 `path:line（说明）`、`path#Lline`、`path:line-end`）；
 * - `N/A` / `无` / `—` / `不适用` 是显式无引用语义，只有非 OK 行允许出现在非必需槽位；
 * - `测试文件::用例名` 校验测试文件存在且用例名真实出现在文件中；
 * - 只读仓库文件，不运行测试、不启动浏览器、不修改 apps/packages。
 *
 * 输出：
 * - docs/progress/functional-audit/validation.json
 * - docs/progress/functional-audit/validation.md
 *
 * 退出码：存在结构/证据失败、重复 id、未知 id 或矩阵为空时返回 1；
 * 仅覆盖缺失（主填充尚未完成）时也返回 1，但独立记录，不计入 failures。
 *
 * 用法：node scripts/audit/validate-matrix.mjs [--root <dir>] [--quiet]
 */
import path from 'node:path';

import {
  AUDIT_REL,
  INVENTORY_REL,
  MATRIX_REL,
  STATUSES,
  STATUS_SET,
  emptyStatusCounts,
  inspectRef,
  naReason,
  nowIso,
  parseCliArgs,
  refsFromValue,
  relativePath,
  resolveRootOption,
  uiNoteFor,
  writeJson,
  writeText,
} from './audit-common.mjs';
import { loadInventories, loadMatrix } from './matrix-common.mjs';
import { renderMarkdown } from './validate-matrix-report.mjs';

const EVIDENCE_STATUSES = new Set(['OK', 'PARTIAL', 'BROKEN']);

const FIELD_KEYS = {
  ui: {
    handler: ['handler', 'handlerApi', 'handlerAPI', 'handlerEvidence'],
    api: ['api'],
    backend: ['backend'],
    functional: ['functionalEvidence', 'functional', 'evidence'],
    ui: ['uiEvidence'],
    boundary: ['boundarySource'],
    screenshots: ['screenshotEvidence', 'screenshots'],
  },
  req: {
    handler: ['implementation', 'handlerApi', 'handlerAPI', 'handler', 'handlerEvidence'],
    api: ['api'],
    backend: ['backend', 'deployEvidence'],
    functional: ['testEvidence', 'functionalEvidence', 'functional', 'evidence'],
    ui: ['uiEvidence'],
    boundary: ['boundarySource'],
    screenshots: ['screenshots', 'screenshotEvidence'],
  },
};

const FIELD_STAT = {
  handlerApi: 'handlerRefs',
  api: 'apiRefs',
  backend: 'backendRefs',
  functionalEvidence: 'functionalRefs',
  uiEvidence: 'uiRefs',
  boundarySource: 'boundaryRefs',
  screenshots: 'screenshotRefs',
};

function help() {
  console.log(
    [
      '用法：node scripts/audit/validate-matrix.mjs [选项]',
      '',
      '选项：',
      '  --root <dir>           仓库根目录（默认脚本所在仓库）',
      '  --inventory-dir <dir>  清单目录（默认 docs/progress/functional-audit/inventory）',
      '  --matrix-dir <dir>     矩阵目录（默认 docs/progress/functional-audit/matrix）',
      '  --out-dir <dir>        输出目录（默认 docs/progress/functional-audit）',
      '  --quiet                只输出退出码摘要',
      '  --help                 显示帮助',
    ].join('\n'),
  );
}

function makeFailure(code, message, context = {}) {
  return { code, message, ...context };
}

function rowContext(row) {
  const kinds = [...new Set(row.targets.map((target) => target.kind))];
  return {
    ids: row.targets.map((target) => target.id),
    kind: kinds.length === 1 ? kinds[0] : kinds.length === 0 ? 'unknown' : 'mixed',
    file: row.file,
    matrixRow: row.index,
  };
}

function validateInventory(inventory, failures) {
  const result = {};
  for (const kind of ['ui', 'req']) {
    const ids = new Set();
    const duplicates = [];
    for (const item of inventory[kind].items) {
      if (!item.id) {
        failures.push(makeFailure('inventory.id-missing', '清单条目缺少 id', { kind, file: inventory[kind].file }));
        continue;
      }
      if (ids.has(item.id)) duplicates.push(item.id);
      ids.add(item.id);
    }
    if (duplicates.length > 0) {
      failures.push(
        makeFailure('inventory.duplicate-id', `清单存在重复 id：${duplicates.slice(0, 10).join(', ')}`, {
          kind,
          file: inventory[kind].file,
          ids: duplicates,
        }),
      );
    }
    const declared = inventory[kind].summary?.total;
    if (typeof declared === 'number' && declared !== inventory[kind].items.length) {
      failures.push(
        makeFailure('inventory.count-mismatch', `summary.total=${declared}，实际条目 ${inventory[kind].items.length}`, {
          kind,
          file: inventory[kind].file,
        }),
      );
    }
    result[kind] = { ids, duplicates };
  }
  return result;
}

function isHttpEndpoint(value) {
  const text = String(value ?? '').trim();
  return /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\//iu.test(text) || text.startsWith('/api/');
}

/**
 * 把字段值归一成证据条目。
 * 条目分三类：ref（真实引用）、na（显式不适用）、endpoint（HTTP 端点，仅 api 字段上下文）。
 */
function collectEntries(raw, keys, options = {}) {
  const { firstOnly = true } = options;
  let present = false;
  const entries = [];
  const addValue = (value, key) => {
    if (value === undefined || value === null) return;
    if (typeof value === 'string') {
      if (!value.trim()) return;
      present = true;
      const na = naReason(value);
      if (na) {
        entries.push({ kind: 'na', raw: value, reason: na, key });
        return;
      }
      if (key === 'api' && isHttpEndpoint(value)) {
        entries.push({ kind: 'endpoint', raw: value, key });
        return;
      }
      for (const ref of refsFromValue(value, { firstOnly })) entries.push({ kind: 'ref', ref, key });
      return;
    }
    if (Array.isArray(value)) {
      present = true;
      for (const item of value) addValue(item, key);
      return;
    }
    present = true;
    for (const ref of refsFromValue(value, { firstOnly })) entries.push({ kind: 'ref', ref, key });
  };
  for (const key of keys) {
    if (!(key in raw)) continue;
    addValue(raw[key], key);
  }
  return { present, entries };
}

function emptyEvidenceStats() {
  return {
    total: 0,
    valid: 0,
    invalid: 0,
    naRefs: 0,
    handlerRefs: 0,
    apiRefs: 0,
    backendRefs: 0,
    functionalRefs: 0,
    uiRefs: 0,
    testRefs: 0,
    screenshotRefs: 0,
    boundaryRefs: 0,
    apiEndpointRefs: 0,
  };
}

function addEvidence(stats, bucket, key, amount = 1) {
  stats[key] += amount;
  bucket[key] += amount;
}

function inspectDimension(row, name, collected, root, stats, failures) {
  const bucket = row.targets.some((target) => target.kind === 'ui') ? stats.byKind.ui : stats.byKind.req;
  const dimension = { name, present: collected.present, refs: 0, valid: 0, invalid: 0, na: 0, endpoint: 0 };
  for (const entry of collected.entries) {
    if (entry.kind === 'na') {
      dimension.na += 1;
      addEvidence(stats, bucket, 'naRefs');
      continue;
    }
    if (entry.kind === 'endpoint') {
      dimension.endpoint += 1;
      addEvidence(stats, bucket, 'apiEndpointRefs');
      continue;
    }
    dimension.refs += 1;
    addEvidence(stats, bucket, 'total');
    if (FIELD_STAT[name]) addEvidence(stats, bucket, FIELD_STAT[name]);
    const checked = inspectRef(entry.ref, root);
    if (!checked.ok) {
      dimension.invalid += 1;
      addEvidence(stats, bucket, 'invalid');
      failures.push(
        makeFailure(checked.code, checked.message, {
          ...rowContext(row),
          field: name,
          ref: checked.ref,
          line: checked.line ?? null,
        }),
      );
      continue;
    }
    dimension.valid += 1;
    addEvidence(stats, bucket, 'valid');
    if (checked.testName) addEvidence(stats, bucket, 'testRefs');
  }
  return dimension;
}

function requireEvidence(row, dimension, failures, message, code = 'evidence.missing') {
  if (dimension.refs > 0) return true;
  if (dimension.na > 0) {
    if (dimension.name !== 'handlerApi') {
      failures.push(
        makeFailure('evidence.na-not-allowed', `${message}；该槽位不允许写 N/A`, {
          ...rowContext(row),
          field: dimension.name,
        }),
      );
    }
    return false;
  }
  failures.push(
    makeFailure(code, message, {
      ...rowContext(row),
      field: dimension.name,
    }),
  );
  return false;
}

function validateRow(row, root, stats, failures) {
  if (row.targets.length === 0) {
    failures.push(
      makeFailure('row.id.missing', '矩阵行缺少 uiId / reqId / id，无法归属到 UI 或 REQ', {
        file: row.file,
        matrixRow: row.index,
        field: 'id',
      }),
    );
    return;
  }
  if (!row.status) {
    failures.push(makeFailure('status.missing', '矩阵行缺少 status', { ...rowContext(row), field: 'status' }));
    return;
  }
  if (!STATUS_SET.has(row.status)) {
    failures.push(
      makeFailure('status.invalid', `status=${row.status}，允许值：${STATUSES.join(' / ')}`, {
        ...rowContext(row),
        field: 'status',
      }),
    );
    return;
  }

  const kinds = new Set(row.targets.map((target) => target.kind));
  const isUi = kinds.has('ui');
  const isReq = kinds.has('req');
  const notes = uiNoteFor(row.raw) ?? '';

  const handler = inspectDimension(row, 'handlerApi', collectEntries(row.raw, isReq && !isUi ? FIELD_KEYS.req.handler : FIELD_KEYS.ui.handler), root, stats, failures);
  const api = inspectDimension(row, 'api', collectEntries(row.raw, FIELD_KEYS.ui.api), root, stats, failures);
  const backend = inspectDimension(
    row,
    'backend',
    collectEntries(row.raw, isReq && !isUi ? FIELD_KEYS.req.backend : FIELD_KEYS.ui.backend),
    root,
    stats,
    failures,
  );
  const functional = inspectDimension(
    row,
    'functionalEvidence',
    collectEntries(row.raw, isReq && !isUi ? FIELD_KEYS.req.functional : FIELD_KEYS.ui.functional),
    root,
    stats,
    failures,
  );
  const ui = inspectDimension(row, 'uiEvidence', collectEntries(row.raw, FIELD_KEYS.ui.ui), root, stats, failures);
  const boundaryCollected = collectEntries(row.raw, FIELD_KEYS.req.boundary);
  const boundary = inspectDimension(row, 'boundarySource', boundaryCollected, root, stats, failures);

  // handlerApi 不是可写 N/A 的槽位；任何状态下都不允许用 N/A 代替处理入口证据。
  if (handler.na > 0) {
    failures.push(
      makeFailure('evidence.na-not-allowed', 'handlerApi 不允许写 N/A', {
        ...rowContext(row),
        field: 'handlerApi',
      }),
    );
  }
  inspectDimension(
    row,
    'screenshots',
    collectEntries(row.raw, isReq && !isUi ? FIELD_KEYS.req.screenshots : FIELD_KEYS.ui.screenshots, { firstOnly: false }),
    root,
    stats,
    failures,
  );

  if (EVIDENCE_STATUSES.has(row.status)) {
    if (handler.valid === 0) {
      requireEvidence(row, handler, failures, `${row.status} 行的 handlerApi/handler 必须是合法 path:line`);
    }
    if (functional.valid === 0) {
      if (row.status === 'OK') {
        requireEvidence(row, functional, failures, 'OK 行的 functionalEvidence 必须是合法 path:line');
      } else if (functional.refs === 0 && functional.na === 0) {
        requireEvidence(row, functional, failures, `${row.status} 行的 functionalEvidence 缺失`);
      }
    }
    if (row.status === 'OK') {
      // OK 行：api/backend 允许因产品无网络写 N/A，但必须有 notes 说明，且 handler/api 至少一条真实证据。
      for (const dimension of [api, backend]) {
        if (dimension.na === 0) continue;
        if (!notes.trim()) {
          failures.push(
            makeFailure('evidence.na-notes-missing', `OK 行 ${dimension.name} 使用 N/A 时必须在 notes 说明原因`, {
              ...rowContext(row),
              field: dimension.name,
            }),
          );
        }
        if (handler.valid === 0 && api.valid === 0) {
          failures.push(
            makeFailure('evidence.na-no-handler', `OK 行 ${dimension.name} 使用 N/A 时必须有有效 handler/api 证据`, {
              ...rowContext(row),
              field: dimension.name,
            }),
          );
        }
      }
      if (isUi && ui.valid === 0 && ui.refs === 0) {
        failures.push(
          makeFailure('uiEvidence.missing', 'OK 的 UI 行必须提供合法 uiEvidence（N/A 不能替代）', {
            ...rowContext(row),
            field: 'uiEvidence',
          }),
        );
      }
    } else if (handler.valid === 0 && functional.valid === 0 && ui.valid === 0 && backend.valid === 0) {
      failures.push(
        makeFailure('evidence.partial-no-evidence', `${row.status} 行至少要有一条合法证据引用`, {
          ...rowContext(row),
          field: 'functionalEvidence',
        }),
      );
    }
  }

  if (row.status === 'P1') {
    if (boundary.refs === 0) {
      failures.push(
        makeFailure('p1.boundary.missing', 'P1 行必须提供 boundarySource（文档 file:line）', {
          ...rowContext(row),
          field: 'boundarySource',
        }),
      );
    }
    for (const entry of boundaryCollected.entries) {
      if (entry.kind !== 'ref') continue;
      const checked = inspectRef(entry.ref, root);
      if (checked.ok && !checked.path.startsWith('docs/')) {
        failures.push(
          makeFailure('p1.boundary.not-doc', `boundarySource 必须指向 docs/ 下的文档：${checked.path}`, {
            ...rowContext(row),
            field: 'boundarySource',
            ref: checked.ref,
          }),
        );
      }
    }
  }

  if (isUi) {
    if (ui.present && ui.refs === 0 && ui.na === 0 && !notes) {
      failures.push(
        makeFailure('uiEvidence.missing', 'UI 行必须提供 uiEvidence 或 uiEvidenceNote 说明', {
          ...rowContext(row),
          field: 'uiEvidence',
        }),
      );
    } else if (!ui.present && !notes) {
      failures.push(
        makeFailure('uiEvidence.missing', 'UI 行必须提供 uiEvidence 或 uiEvidenceNote 说明', {
          ...rowContext(row),
          field: 'uiEvidence',
        }),
      );
    }
  }

  // 截图是可选证据；空数组合法，非空时已在上方逐条校验。
}

function statusSummary(items, byKey) {
  const counts = emptyStatusCounts();
  let covered = 0;
  let missing = 0;
  let duplicate = 0;
  let invalidStatus = 0;
  for (const item of items) {
    const rows = byKey.get(`${item.kind}:${item.id}`) ?? byKey.get(item.id) ?? [];
    if (rows.length === 0) {
      missing += 1;
      continue;
    }
    covered += 1;
    if (rows.length > 1) duplicate += 1;
    let status = rows[0].status;
    if (!STATUS_SET.has(status)) {
      invalidStatus += 1;
      status = 'UNCHECKED';
    }
    counts[status] += 1;
  }
  return { total: items.length, covered, missing, duplicate, invalidStatus, status: counts };
}

function buildInputMeta(root, options) {
  return {
    generatedAt: nowIso(),
    script: 'scripts/audit/validate-matrix.mjs',
    command: 'node scripts/audit/validate-matrix.mjs',
    repoRoot: '.',
    inventoryFiles: {
      ui: `${INVENTORY_REL}/ui-inventory.json`,
      req: `${INVENTORY_REL}/req-inventory.json`,
    },
    matrixDir: relativePath(root, path.resolve(options.matrixDir)),
    outDir: relativePath(root, path.resolve(options.outDir)),
    statusEnum: STATUSES,
    positionBase: { line: 1, column: 1 },
  };
}

function validate(root, options) {
  const failures = [];
  const stats = {
    ...emptyEvidenceStats(),
    byKind: { ui: emptyEvidenceStats(), req: emptyEvidenceStats() },
  };

  const inventory = loadInventories(root, path.resolve(options.inventoryDir));
  const inventoryIndex = validateInventory(inventory, failures);
  const matrix = loadMatrix(root, path.resolve(options.matrixDir));

  const byKey = new Map();
  const unknownIds = [];
  for (const row of matrix.rows) {
    for (const target of row.targets) {
      if (target.kind !== 'ui' && target.kind !== 'req') {
        unknownIds.push({ kind: target.kind, id: target.id, file: row.file, matrixRow: row.index, status: row.status });
        continue;
      }
      if (!inventoryIndex[target.kind].ids.has(target.id)) {
        unknownIds.push({ kind: target.kind, id: target.id, file: row.file, matrixRow: row.index, status: row.status });
        continue;
      }
      const key = `${target.kind}:${target.id}`;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(row);
    }
  }

  for (const row of matrix.rows) validateRow(row, root, stats, failures);

  if (matrix.errors.length > 0) {
    for (const error of matrix.errors) failures.push(makeFailure('matrix.parse', `矩阵 JSON 解析失败：${error.message}`, { file: error.file }));
  }
  if (matrix.files.length === 0) {
    failures.push(makeFailure('matrix.empty', '未找到任何矩阵文件：docs/progress/functional-audit/matrix/*.json', { field: 'matrix' }));
  }

  const duplicateIds = [];
  for (const [key, rows] of byKey.entries()) {
    if (rows.length <= 1) continue;
    const [kind, id] = key.split(':');
    duplicateIds.push({
      kind,
      id,
      count: rows.length,
      rows: rows.map((row) => ({ file: row.file, matrixRow: row.index, status: row.status })),
    });
    failures.push(
      makeFailure('id.duplicate', `${id} 在矩阵中出现 ${rows.length} 次`, {
        kind,
        ids: [id],
        field: 'id',
        file: rows[0].file,
        matrixRow: rows[0].index,
      }),
    );
  }

  const lostIds = [];
  for (const kind of ['ui', 'req']) {
    for (const item of inventory[kind].items) {
      if (byKey.has(`${kind}:${item.id}`)) continue;
      lostIds.push({
        kind,
        id: item.id,
        title: item.title ?? item.text ?? item.elementName ?? null,
        sourceFile: item.file ?? item.sourceFile ?? null,
        sourceLine: item.line ?? item.sourceLine ?? null,
        category: item.category ?? item.screenHint ?? null,
      });
    }
  }

  for (const unknown of unknownIds) {
    failures.push(
      makeFailure('id.unknown', `${unknown.id} 不在对应清单中`, {
        kind: unknown.kind,
        ids: [unknown.id],
        field: 'id',
        file: unknown.file,
        matrixRow: unknown.matrixRow,
      }),
    );
  }

  failures.sort((a, b) => {
    const code = a.code.localeCompare(b.code);
    if (code !== 0) return code;
    const file = String(a.file ?? '').localeCompare(String(b.file ?? ''));
    if (file !== 0) return file;
    return (a.matrixRow ?? -1) - (b.matrixRow ?? -1);
  });

  const uiStatus = statusSummary(inventory.ui.items.map((item) => ({ ...item, kind: 'ui' })), byKey);  const reqStatus = statusSummary(inventory.req.items.map((item) => ({ ...item, kind: 'req' })), byKey);
  const allStatus = emptyStatusCounts();
  for (const status of STATUSES) allStatus[status] = uiStatus.status[status] + reqStatus.status[status];
  const allTotal = uiStatus.total + reqStatus.total;
  const allCovered = uiStatus.covered + reqStatus.covered;
  const allMissing = uiStatus.missing + reqStatus.missing;
  const allDuplicate = uiStatus.duplicate + reqStatus.duplicate;
  const coverageMissing = {
    code: 'coverage.missing',
    total: lostIds.length,
    ui: lostIds.filter((item) => item.kind === 'ui').length,
    req: lostIds.filter((item) => item.kind === 'req').length,
    note: '主填充尚未完成的矩阵行；不计入 evidence failures，属后续填充。',
  };

  const exitCode = failures.length > 0 || lostIds.length > 0 || duplicateIds.length > 0 || matrix.files.length === 0 ? 1 : 0;
  const checks = {
    inventoryLoaded: true,
    matrixFilesPresent: matrix.files.length > 0,
    matrixParsed: matrix.errors.length === 0,
    idsCovered: lostIds.length === 0,
    idsUnique: duplicateIds.length === 0,
    idsKnown: unknownIds.length === 0,
    statusEnumValid: !failures.some((failure) => failure.code.startsWith('status.')),
    requiredEvidenceValid: !failures.some(
      (failure) =>
        ['handlerApi', 'backend', 'functionalEvidence'].includes(failure.field) ||
        failure.code.startsWith('evidence.'),
    ),
    uiEvidenceValid: !failures.some((failure) => failure.field === 'uiEvidence'),
    p1BoundaryValid: !failures.some((failure) => failure.field === 'boundarySource'),
    screenshotsValid: !failures.some((failure) => failure.field === 'screenshots'),
    testsValid: !failures.some((failure) => failure.code.includes('test-')),
  };

  return {
    meta: buildInputMeta(root, options),
    summary: {
      total: { ui: uiStatus.total, req: reqStatus.total, all: allTotal },
      covered: { ui: uiStatus.covered, req: reqStatus.covered, all: allCovered },
      missing: { ui: uiStatus.missing, req: reqStatus.missing, all: allMissing },
      duplicate: { ui: uiStatus.duplicate, req: reqStatus.duplicate, all: allDuplicate },
      status: { ui: uiStatus.status, req: reqStatus.status, all: allStatus },
      matrix: { files: matrix.files.length, rows: matrix.rows.length, parseErrors: matrix.errors.length },
      evidence: {
        total: stats.total,
        valid: stats.valid,
        invalid: stats.invalid,
        naRefs: stats.naRefs,
        handlerRefs: stats.handlerRefs,
        apiRefs: stats.apiRefs,
        backendRefs: stats.backendRefs,
        functionalRefs: stats.functionalRefs,
        uiRefs: stats.uiRefs,
        testRefs: stats.testRefs,
        screenshotRefs: stats.screenshotRefs,
        boundaryRefs: stats.boundaryRefs,
        apiEndpointRefs: stats.apiEndpointRefs,
      },
      evidenceByKind: stats.byKind,
      failures: failures.length,
      coverageMissing,
      lostIds: lostIds.length,
      unknownIds: unknownIds.length,
      duplicateIds: duplicateIds.length,
      exitCode,
    },
    checks,
    matrix: { files: matrix.files, fileStats: matrix.fileStats, parseErrors: matrix.errors },
    inventory: {
      ui: { file: inventory.ui.file, total: inventory.ui.items.length, summary: inventory.ui.summary },
      req: { file: inventory.req.file, total: inventory.req.items.length, summary: inventory.req.summary },
    },
    coverage: coverageMissing,
    lostIds,
    duplicateIds,
    unknownIds,
    failures,
  };
}

function fatalReport(root, options, error) {
  return {
    meta: buildInputMeta(root, options),
    summary: {
      fatal: true,
      total: { ui: 0, req: 0, all: 0 },
      covered: { ui: 0, req: 0, all: 0 },
      missing: { ui: 0, req: 0, all: 0 },
      duplicate: { ui: 0, req: 0, all: 0 },
      status: { ui: emptyStatusCounts(), req: emptyStatusCounts(), all: emptyStatusCounts() },
      matrix: { files: 0, rows: 0, parseErrors: 0 },
      evidence: {},
      failures: 1,
      coverageMissing: { code: 'coverage.missing', total: 0, ui: 0, req: 0 },
      lostIds: 0,
      unknownIds: 0,
      duplicateIds: 0,
      exitCode: 1,
    },
    checks: { inventoryLoaded: false },
    matrix: { files: [], fileStats: [], parseErrors: [] },
    inventory: {},
    coverage: { total: 0, ui: 0, req: 0 },
    lostIds: [],
    duplicateIds: [],
    unknownIds: [],
    failures: [makeFailure('fatal', error.message)],
  };
}

function main() {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    help();
    return 0;
  }
  const root = resolveRootOption(options);
  const outDir = options['out-dir'] && options['out-dir'] !== true
    ? path.resolve(process.cwd(), options['out-dir'])
    : path.join(root, AUDIT_REL);
  const normalized = {
    ...options,
    root,
    outDir,
    inventoryDir: options['inventory-dir'] && options['inventory-dir'] !== true
      ? path.resolve(process.cwd(), options['inventory-dir'])
      : path.join(root, INVENTORY_REL),
    matrixDir: options['matrix-dir'] && options['matrix-dir'] !== true
      ? path.resolve(process.cwd(), options['matrix-dir'])
      : path.join(root, MATRIX_REL),
  };

  let report;
  try {
    report = validate(root, normalized);
  } catch (error) {
    report = fatalReport(root, normalized, error);
  }

  writeJson(path.join(outDir, 'validation.json'), report);
  writeText(path.join(outDir, 'validation.md'), renderMarkdown(report));

  if (!options.quiet) {
    if (report.summary.fatal) {
      console.error(`[validate-matrix] 致命错误：${report.failures[0]?.message}`);
    } else {
      console.log(
        `[validate-matrix] UI ${report.summary.covered.ui}/${report.summary.total.ui}，REQ ${report.summary.covered.req}/${report.summary.total.req}；` +
          `覆盖缺失 ${report.summary.coverageMissing.total}，失败项 ${report.summary.failures}，失败证据 ${report.summary.evidence.invalid}，N/A ${report.summary.evidence.naRefs}`,
      );
      console.log(`[validate-matrix] 退出码 ${report.summary.exitCode}${report.summary.failures === 0 && report.summary.coverageMissing.total > 0 ? '（仅因覆盖缺失）' : ''}`);
    }
    console.log(`[validate-matrix] 输出 ${relativePath(root, path.join(outDir, 'validation.json'))} / ${relativePath(root, path.join(outDir, 'validation.md'))}`);
  }
  return report.summary.exitCode ?? 1;
}

process.exitCode = main();
