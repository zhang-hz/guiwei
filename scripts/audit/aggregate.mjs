#!/usr/bin/env node
/**
 * 全量功能矩阵聚合器。
 *
 * 输入：
 * - docs/progress/functional-audit/inventory/ui-inventory.json
 * - docs/progress/functional-audit/inventory/req-inventory.json
 * - docs/progress/functional-audit/matrix/*.json
 *
 * 输出：
 * - docs/progress/functional-audit/implementation-matrix.md（全量逐功能表）
 * - docs/progress/functional-audit/coverage-stats.json（按域统计）
 *
 * 缺失矩阵行不伪造状态：统一显示 UNCHECKED，并在说明列标注“矩阵缺少该 id”。
 * 用法：node scripts/audit/aggregate.mjs [--root <dir>] [--out-dir <dir>]
 */
import path from 'node:path';

import {
  AUDIT_REL,
  INVENTORY_REL,
  MATRIX_REL,
  STATUSES,
  STATUS_SET,
  backendRefs,
  boundaryRefs,
  collectScreenshots,
  emptyStatusCounts,
  formatIdRanges,
  functionalRefs,
  handlerRefs,
  mdCell,
  nowIso,
  parseCliArgs,
  relativePath,
  resolveRootOption,
  summarizeRefs,
  uiNoteFor,
  uiRefs,
  writeJson,
  writeText,
} from './audit-common.mjs';
import { loadInventories, loadMatrix } from './matrix-common.mjs';

function help() {
  console.log(
    [
      '用法：node scripts/audit/aggregate.mjs [选项]',
      '',
      '选项：',
      '  --root <dir>           仓库根目录（默认脚本所在仓库）',
      '  --inventory-dir <dir>  清单目录（默认 docs/progress/functional-audit/inventory）',
      '  --matrix-dir <dir>     矩阵目录（默认 docs/progress/functional-audit/matrix）',
      '  --out-dir <dir>        输出目录（默认 docs/progress/functional-audit）',
      '  --help                 显示帮助',
    ].join('\n'),
  );
}

function uiTitle(element) {
  const name = element.elementName ?? element.component ?? element.testid ?? element.id;
  const text = element.text ? ` — ${element.text}` : '';
  return `${name}${text}`;
}

function uiDomain(element, row) {
  return row?.domain || element.screenHint || element.component || element.file?.split('/').slice(0, 3).join('/') || '未分组';
}

function reqDomain(requirement, row) {
  return row?.domain || requirement.category || requirement.sourceKind || '未分组';
}

function sourceOf(kind, item) {
  if (kind === 'ui') return `${item.file ?? '—'}:${item.line ?? '—'}`;
  return `${item.sourceFile ?? '—'}:${item.sourceLine ?? '—'}`;
}

function buildEntry(kind, item, rows, matrixFilesCount) {
  const first = rows[0] ?? null;
  const rawStatus = first?.status ?? null;
  const status = rawStatus && STATUS_SET.has(rawStatus) ? rawStatus : 'UNCHECKED';
  const missing = rows.length === 0;
  const duplicate = rows.length > 1;
  const notes = [];
  if (matrixFilesCount === 0) notes.push('矩阵未提供');
  else if (missing) notes.push('矩阵缺少该 id');
  if (rawStatus && !STATUS_SET.has(rawStatus)) notes.push(`非法状态：${rawStatus}`);
  if (duplicate) notes.push(`矩阵重复 ${rows.length} 次，取首行`);

  const rawRow = first?.raw ?? null;
  const handler = handlerRefs(rawRow);
  const backend = backendRefs(rawRow);
  const functional = functionalRefs(rawRow);
  const ui = uiRefs(rawRow);
  const boundary = boundaryRefs(rawRow);
  const screenshots = collectScreenshots(rawRow);
  const note = uiNoteFor(rawRow);

  return {
    kind,
    id: item.id,
    domain: kind === 'ui' ? uiDomain(item, first) : reqDomain(item, first),
    area: kind === 'ui' ? item.file?.split('/').slice(0, 2).join('/') : item.sourceKind ?? 'requirements',
    title: kind === 'ui' ? uiTitle(item) : item.title ?? item.rawId ?? item.id,
    source: sourceOf(kind, item),
    rawId: item.rawId ?? null,
    category: item.category ?? item.screenHint ?? null,
    status,
    rawStatus,
    missing,
    duplicateCount: rows.length,
    notes,
    handler,
    backend,
    functional,
    ui: ui.length > 0 ? ui : note ? [{ raw: note, path: null, line: null }] : [],
    boundary,
    screenshots,
    row: first,
  };
}

function aggregateEntries(entries) {
  const status = emptyStatusCounts();
  let covered = 0;
  let missing = 0;
  let duplicate = 0;
  for (const entry of entries) {
    if (entry.missing) {
      missing += 1;
      continue;
    }
    covered += 1;
    status[entry.status] += 1;
    if (entry.duplicateCount > 1) duplicate += 1;
  }
  const total = entries.length;
  return {
    total,
    covered,
    missing,
    duplicate,
    uncovered: missing + status.UNCHECKED,
    coverageRate: total === 0 ? 0 : Number((covered / total).toFixed(4)),
    status,
  };
}

function groupBy(entries, keyFn) {
  const groups = new Map();
  for (const entry of entries) {
    const key = keyFn(entry);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return [...groups.entries()]
    .map(([key, group]) => {
      const stats = aggregateEntries(group);
      return {
        kind: group[0]?.kind ?? null,
        domain: key,
        ...stats,
      };
    })
    .sort((a, b) => {
      const order = { ui: 0, req: 1 };
      const kind = (order[a.kind] ?? 9) - (order[b.kind] ?? 9);
      return kind !== 0 ? kind : a.domain.localeCompare(b.domain);
    });
}

function buildStats(root, options, inventory, matrix, entries) {
  const uiEntries = entries.filter((entry) => entry.kind === 'ui');
  const reqEntries = entries.filter((entry) => entry.kind === 'req');
  const uiTotals = aggregateEntries(uiEntries);
  const reqTotals = aggregateEntries(reqEntries);
  const allTotals = aggregateEntries(entries);

  const known = {
    ui: new Set(uiEntries.map((entry) => entry.id)),
    req: new Set(reqEntries.map((entry) => entry.id)),
  };
  const unknown = [];
  const seenUnknown = new Set();
  for (const row of matrix.rows) {
    for (const target of row.targets) {
      if (!known[target.kind]?.has(target.id)) {
        const key = `${target.kind}:${target.id}`;
        if (seenUnknown.has(key)) continue;
        seenUnknown.add(key);
        unknown.push({ kind: target.kind, id: target.id, file: row.file, matrixRow: row.index });
      }
    }
  }
  const keyRows = new Map();
  for (const row of matrix.rows) {
    for (const target of row.targets) {
      const key = `${target.kind}:${target.id}`;
      if (!keyRows.has(key)) keyRows.set(key, []);
      keyRows.get(key).push({ file: row.file, matrixRow: row.index, status: row.status });
    }
  }
  const duplicates = entries
    .filter((entry) => entry.duplicateCount > 1)
    .map((entry) => ({
      kind: entry.kind,
      id: entry.id,
      count: entry.duplicateCount,
      rows: keyRows.get(`${entry.kind}:${entry.id}`) ?? [],
    }));

  return {
    meta: {
      schemaVersion: 1,
      generatedAt: nowIso(),
      script: 'scripts/audit/aggregate.mjs',
      command: 'node scripts/audit/aggregate.mjs',
      repoRoot: '.',
      statusEnum: STATUSES,
      inventory: { ui: inventory.ui.file, req: inventory.req.file },
      matrixDir: relativePath(root, path.resolve(options.matrixDir)),
      outputs: {
        markdown: `${AUDIT_REL}/implementation-matrix.md`,
        stats: `${AUDIT_REL}/coverage-stats.json`,
      },
    },
    totals: {
      ui: uiTotals,
      req: reqTotals,
      all: allTotals,
    },
    byDomain: groupBy(entries, (entry) => entry.domain),
    byArea: groupBy(entries, (entry) => entry.area),
    matrix: {
      files: matrix.files,
      rows: matrix.rows.length,
      parseErrors: matrix.errors,
      duplicateIds: duplicates,
      unknownIds: unknown,
    },
    missing: {
      ui: uiEntries.filter((entry) => entry.missing).map((entry) => entry.id),
      req: reqEntries.filter((entry) => entry.missing).map((entry) => entry.id),
    },
  };
}

function rate(value) {
  return `${(value * 100).toFixed(1)}%`;
}

function statusCells(counts) {
  return STATUSES.map((status) => counts[status]).join(' | ');
}

function renderMarkdown(stats, entries) {
  const lines = [];
  lines.push('# 功能实现矩阵');
  lines.push('');
  lines.push(`> 生成时间：${stats.meta.generatedAt}`);
  lines.push('> 聚合脚本：`scripts/audit/aggregate.mjs`');
  lines.push('> 状态枚举：`OK / PARTIAL / BROKEN / P1 / UNCHECKED`');
  lines.push('> 缺失矩阵行显示 UNCHECKED，并在说明列标注；UNCHECKED 不代表功能不存在。');
  lines.push('> 汇总表的 UNCHECKED 只统计已进入矩阵的行；未进入矩阵的行单列在“缺失”。');
  lines.push('');

  const { totals } = stats;
  lines.push('## 1. 覆盖统计');
  lines.push('');
  lines.push('| 类型 | 总数 | 已覆盖 | 覆盖率 | OK | PARTIAL | BROKEN | P1 | UNCHECKED | 缺失 | 重复 |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const [label, value] of [['UI', totals.ui], ['REQ', totals.req], ['合计', totals.all]]) {
    lines.push(
      `| ${label} | ${value.total} | ${value.covered} | ${rate(value.coverageRate)} | ${statusCells(value.status)} | ${value.missing} | ${value.duplicate} |`,
    );
  }
  lines.push('');
  lines.push('### 按域统计');
  lines.push('');
  lines.push('| 类型 | 域 | 总数 | 已覆盖 | OK | PARTIAL | BROKEN | P1 | UNCHECKED | 缺失 |');
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const group of stats.byDomain) {
    lines.push(
      `| ${mdCell(group.kind)} | ${mdCell(group.domain)} | ${group.total} | ${group.covered} | ${statusCells(group.status)} | ${group.missing} |`,
    );
  }
  lines.push('');
  lines.push('### 矩阵输入');
  lines.push('');
  lines.push(`- 矩阵文件：${stats.matrix.files.length} 个；矩阵行：${stats.matrix.rows} 行。`);
  for (const file of stats.matrix.files) lines.push(`  - \`${file}\``);
  if (stats.matrix.parseErrors.length > 0) {
    lines.push('');
    lines.push('解析失败：');
    for (const error of stats.matrix.parseErrors) lines.push(`- \`${error.file}\`：${error.message}`);
  }
  lines.push('');

  lines.push('## 2. UI 元素逐项');
  lines.push('');
  lines.push('| ID | 域 | 元素 | 源位置 | 状态 | handlerApi | backend | functionalEvidence | uiEvidence / 说明 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const entry of entries.filter((item) => item.kind === 'ui')) {
    const uiCell = entry.ui.length > 0 ? summarizeRefs(entry.ui) : '—';
    const note = entry.notes.length > 0 ? `<br>${entry.notes.join('；')}` : '';
    lines.push(
      `| ${mdCell(entry.id)} | ${mdCell(entry.domain)} | ${mdCell(entry.title)} | ${mdCell(entry.source)} | ${mdCell(entry.status)} | ${mdCell(summarizeRefs(entry.handler))} | ${mdCell(summarizeRefs(entry.backend))} | ${mdCell(summarizeRefs(entry.functional))} | ${mdCell(uiCell + note)} |`,
    );
  }
  lines.push('');

  lines.push('## 3. 需求逐项');
  lines.push('');
  lines.push('| ID | 域 | 标题 | 源位置 | 状态 | handlerApi | backend | functionalEvidence | boundarySource | 说明 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const entry of entries.filter((item) => item.kind === 'req')) {
    const notes = [...entry.notes];
    if (entry.boundary.length > 0) notes.push(`边界：${summarizeRefs(entry.boundary, 1)}`);
    lines.push(
      `| ${mdCell(entry.id)} | ${mdCell(entry.domain)} | ${mdCell(entry.title)} | ${mdCell(entry.source)} | ${mdCell(entry.status)} | ${mdCell(summarizeRefs(entry.handler))} | ${mdCell(summarizeRefs(entry.backend))} | ${mdCell(summarizeRefs(entry.functional))} | ${mdCell(summarizeRefs(entry.boundary))} | ${mdCell(notes.join('；'))} |`,
    );
  }
  lines.push('');

  lines.push('## 4. 未覆盖清单');
  lines.push('');
  const missingUi = entries.filter((entry) => entry.kind === 'ui' && entry.missing).map((entry) => entry.id);
  const missingReq = entries.filter((entry) => entry.kind === 'req' && entry.missing).map((entry) => entry.id);
  if (missingUi.length === 0 && missingReq.length === 0) {
    lines.push('无缺失行。');
  } else {
    if (missingUi.length > 0) {
      lines.push(`### UI（${missingUi.length}）`);
      lines.push('');
      lines.push('```text');
      lines.push(formatIdRanges(missingUi, 10));
      lines.push('```');
      lines.push('');
    }
    if (missingReq.length > 0) {
      lines.push(`### REQ（${missingReq.length}）`);
      lines.push('');
      lines.push('```text');
      lines.push(formatIdRanges(missingReq, 10));
      lines.push('```');
      lines.push('');
    }
  }

  return lines.join('\n');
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
    matrixDir: options['matrix-dir'] && options['matrix-dir'] !== true
      ? path.resolve(process.cwd(), options['matrix-dir'])
      : path.join(root, MATRIX_REL),
  };

  try {
    const inventory = loadInventories(
      root,
      options['inventory-dir'] && options['inventory-dir'] !== true
        ? path.resolve(process.cwd(), options['inventory-dir'])
        : path.join(root, INVENTORY_REL),
    );
    const matrix = loadMatrix(root, normalized.matrixDir);
    const byKey = new Map();
    for (const row of matrix.rows) {
      for (const target of row.targets) {
        if (target.kind !== 'ui' && target.kind !== 'req') continue;
        const key = `${target.kind}:${target.id}`;
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key).push(row);
      }
    }

    const entries = [];
    for (const item of inventory.ui.items) {
      entries.push(buildEntry('ui', item, byKey.get(`ui:${item.id}`) ?? [], matrix.files.length));
    }
    for (const item of inventory.req.items) {
      entries.push(buildEntry('req', item, byKey.get(`req:${item.id}`) ?? [], matrix.files.length));
    }
    entries.sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`));

    const stats = buildStats(root, normalized, inventory, matrix, entries);
    const markdownFile = path.join(outDir, 'implementation-matrix.md');
    const statsFile = path.join(outDir, 'coverage-stats.json');
    writeText(markdownFile, renderMarkdown(stats, entries));
    writeJson(statsFile, stats);

    console.log(
      `[aggregate] UI ${stats.totals.ui.covered}/${stats.totals.ui.total}（${rate(stats.totals.ui.coverageRate)}），` +
        `REQ ${stats.totals.req.covered}/${stats.totals.req.total}（${rate(stats.totals.req.coverageRate)}）`,
    );
    console.log(`[aggregate] 域 ${stats.byDomain.length} 个；矩阵行 ${stats.matrix.rows} 行`);
    console.log(`[aggregate] 输出 ${relativePath(root, markdownFile)} / ${relativePath(root, statsFile)}`);
    return 0;
  } catch (error) {
    console.error(`[aggregate] 失败：${error.stack ?? error.message}`);
    return 1;
  }
}

process.exitCode = main();
