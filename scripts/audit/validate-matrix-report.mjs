/**
 * 功能矩阵校验报告渲染。
 *
 * 从 validate-matrix.mjs 拆出，保持校验逻辑文件在 800 行内；
 * 只消费校验报告对象，不读取仓库、不做证据判断。
 */
import { formatIdRanges, mdCell } from './audit-common.mjs';

function statusLine(label, counts) {
  return `| ${label} | ${counts.OK} | ${counts.PARTIAL} | ${counts.BROKEN} | ${counts.P1} | ${counts.UNCHECKED} |`;
}

function renderRules() {
  return [
    '## 7. 证据格式与 N/A 规则',
    '',
    '本节说明校验器的证据解析口径，以及此前把带说明文字和 `N/A` 误判为文件不存在的修复。',
    '',
    '### 7.1 可解析引用',
    '',
    '- 文件引用：`path/to/file.ts:42`、`path/to/file.ts#L42`、`path/to/file.ts:42-50`；路径必须能在仓库中找到真实文件，行号必须在文件行数内。',
    '- 带说明：从字段字符串中提取**第一个** `path:line`，路径后允许中文/英文说明括号，例如 `apps/web/src/App.tsx:92（onSwitch；旧原型根组件）` 只校验 `apps/web/src/App.tsx:92`。',
    '- 测试引用：`path/to/file.test.ts::用例名`；校验测试文件存在、用例名真实出现在文件内；同时给出 `:42` 行号时还校验行号。',
    '- 数组字段（`functionalEvidence`、`screenshotEvidence`）逐项处理；字符串字段只取第一处引用，避免把注记里的次要路径当成证据。',
    '',
    '### 7.2 显式无引用（N/A）',
    '',
    '- 可识别：`N/A`、`NA`、`NONE`、`无`、`不适用`、`—`，以及带说明的 `N/A（无网络端点）`。',
    '- `N/A` 不是证据，不参与 `path:line` 计数，单独计入 `evidence.naRefs`；不会判为文件缺失。',
    '- 仅 `PARTIAL` / `BROKEN` / `P1` / `UNCHECKED` 允许在 `api`、`backend`、`uiEvidence`、`functionalEvidence` 这些非必需槽位写 `N/A`。',
    '- `OK` 行：`handlerApi`（UI 行另加 `uiEvidence`）与 `functionalEvidence` 必须有合法引用；`api`/`backend` 若产品确无网络可写 `N/A`，但必须同时有 `notes` 说明，且 `handler/api` 至少一条真实证据，否则失败。',
    '- `handlerApi` 不允许用 `N/A` 代替；`P1` 行必须有指向 `docs/` 文档的 `boundarySource`。',
    '',
    '### 7.3 统计与退出码',
    '',
    '- `evidence.total`：实际参与校验的引用数；`valid` / `invalid`：通过/失败数；`naRefs`：显式 N/A 数；`apiEndpointRefs`：HTTP 端点上下文数（不是文件证据）。',
    '- `summary.failures` 只统计结构/证据失败；`coverageMissing`（未填充行）单独记录，不计入 failures。',
    '- 退出码：存在 failures、重复/未知 id 或矩阵为空时为 1；仅有覆盖缺失时也为 1，但失败清单不会出现 `coverage.missing` 伪证据。',
    '',
    '### 7.4 误报修复',
    '',
    '- 旧口径把整段带说明文字当成路径，且把 `N/A` 当文件，导致 708 条证据误报；',
    '- 现口径先提取第一个 `path:line`、再显式识别 N/A，并保留文件存在、行号范围、测试名匹配与 P1 文档来源校验；真实伪造引用仍会失败。',
    '',
  ];
}

export function renderMarkdown(report) {
  const lines = [];
  lines.push('# 功能矩阵校验');
  lines.push('');
  lines.push(`> 生成时间：${report.meta.generatedAt}`);
  lines.push('> 校验脚本：`scripts/audit/validate-matrix.mjs`');
  lines.push('> 状态枚举：`OK / PARTIAL / BROKEN / P1 / UNCHECKED`');
  lines.push('');
  if (report.summary.fatal) {
    lines.push('## 致命错误');
    lines.push('');
    for (const failure of report.failures) lines.push(`- \`${failure.code}\`：${failure.message}`);
    return lines.join('\n');
  }

  const { summary } = report;
  lines.push('## 1. 统计');
  lines.push('');
  lines.push('| 类型 | 总数 | 已覆盖 | 缺失 | 重复 | 证据引用 | 证据有效 | 证据失败 | 显式 N/A |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  const uiEvidence = summary.evidenceByKind?.ui ?? summary.evidence;
  const reqEvidence = summary.evidenceByKind?.req ?? summary.evidence;
  lines.push(
    `| UI | ${summary.total.ui} | ${summary.covered.ui} | ${summary.missing.ui} | ${summary.duplicate.ui} | ${uiEvidence.total} | ${uiEvidence.valid} | ${uiEvidence.invalid} | ${uiEvidence.naRefs} |`,
  );
  lines.push(
    `| REQ | ${summary.total.req} | ${summary.covered.req} | ${summary.missing.req} | ${summary.duplicate.req} | ${reqEvidence.total} | ${reqEvidence.valid} | ${reqEvidence.invalid} | ${reqEvidence.naRefs} |`,
  );
  lines.push(
    `| 合计 | ${summary.total.all} | ${summary.covered.all} | ${summary.missing.all} | ${summary.duplicate.all} | ${summary.evidence.total} | ${summary.evidence.valid} | ${summary.evidence.invalid} | ${summary.evidence.naRefs} |`,
  );
  lines.push('');
  lines.push('| 类型 | OK | PARTIAL | BROKEN | P1 | UNCHECKED |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: |');
  lines.push(statusLine('UI', summary.status.ui));
  lines.push(statusLine('REQ', summary.status.req));
  lines.push(statusLine('合计', summary.status.all));
  lines.push('');
  lines.push('### 矩阵输入');
  lines.push('');
  lines.push(`- 矩阵目录：\`${report.meta.matrixDir}\``);
  lines.push(`- 矩阵文件：${summary.matrix.files} 个；矩阵行：${summary.matrix.rows} 行；解析失败：${summary.matrix.parseErrors}`);
  for (const file of report.matrix.fileStats) {
    lines.push(`  - \`${file.file}\`：${file.rows} 行${file.error ? `（解析失败：${file.error}）` : ''}`);
  }
  lines.push('');
  lines.push(`- 证据引用：${summary.evidence.total} 条；有效 ${summary.evidence.valid}；失败 ${summary.evidence.invalid}；显式 N/A ${summary.evidence.naRefs}`);
  lines.push(
    `- 其中 handlerApi ${summary.evidence.handlerRefs ?? 0}、api ${summary.evidence.apiRefs ?? 0}、backend ${summary.evidence.backendRefs ?? 0}、functional ${summary.evidence.functionalRefs ?? 0}、UI ${summary.evidence.uiRefs ?? 0}、测试名 ${summary.evidence.testRefs ?? 0}、截图 ${summary.evidence.screenshotRefs ?? 0}、边界 ${summary.evidence.boundaryRefs ?? 0}、HTTP 端点 ${summary.evidence.apiEndpointRefs ?? 0}`,
  );
  lines.push(`- 覆盖缺失：UI ${summary.coverageMissing.ui}、REQ ${summary.coverageMissing.req}、合计 ${summary.coverageMissing.total}（不计入证据 failures，属后续填充）。`);
  lines.push('');

  lines.push('## 2. 丢失行清单（覆盖缺失，不计入 failures）');
  lines.push('');
  const lostUi = report.lostIds.filter((item) => item.kind === 'ui');
  const lostReq = report.lostIds.filter((item) => item.kind === 'req');
  if (report.lostIds.length === 0) {
    lines.push('无。');
  } else {
    lines.push(`共 ${report.lostIds.length} 个：UI ${lostUi.length}，REQ ${lostReq.length}。`);
    lines.push('');
    if (lostUi.length > 0) {
      lines.push(`### UI（${lostUi.length}）`);
      lines.push('');
      lines.push('```text');
      lines.push(formatIdRanges(lostUi.map((item) => item.id), 10));
      lines.push('```');
      lines.push('');
    }
    if (lostReq.length > 0) {
      lines.push(`### REQ（${lostReq.length}）`);
      lines.push('');
      lines.push('```text');
      lines.push(formatIdRanges(lostReq.map((item) => item.id), 10));
      lines.push('```');
      lines.push('');
    }
  }

  lines.push('## 3. 重复 id');
  lines.push('');
  if (report.duplicateIds.length === 0) {
    lines.push('无。');
  } else {
    lines.push('| id | 次数 | 位置 |');
    lines.push('| --- | ---: | --- |');
    for (const duplicate of report.duplicateIds) {
      const places = duplicate.rows.map((row) => `${row.file}#row${row.matrixRow + 1}`).join('<br>');
      lines.push(`| ${mdCell(duplicate.id)} | ${duplicate.count} | ${mdCell(places)} |`);
    }
  }
  lines.push('');

  lines.push('## 4. 未知 id');
  lines.push('');
  if (report.unknownIds.length === 0) {
    lines.push('无。');
  } else {
    lines.push('| id | 类型 | 文件 | 行 |');
    lines.push('| --- | --- | --- | ---: |');
    for (const unknown of report.unknownIds) {
      lines.push(`| ${mdCell(unknown.id)} | ${mdCell(unknown.kind)} | ${mdCell(unknown.file)} | ${unknown.matrixRow + 1} |`);
    }
  }
  lines.push('');

  lines.push('## 5. 失败证据清单');
  lines.push('');
  if (report.failures.length === 0) {
    lines.push('无。');
  } else {
    const grouped = new Map();
    for (const failure of report.failures) {
      if (!grouped.has(failure.code)) grouped.set(failure.code, []);
      grouped.get(failure.code).push(failure);
    }
    for (const [code, entries] of [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      lines.push(`### ${code}（${entries.length}）`);
      lines.push('');
      lines.push('| id / 行 | 字段 | 证据 | 说明 |');
      lines.push('| --- | --- | --- | --- |');
      for (const failure of entries) {
        const id = failure.ids?.length ? failure.ids.join(', ') : failure.file ? `${failure.file}#row${(failure.matrixRow ?? 0) + 1}` : '—';
        lines.push(`| ${mdCell(id)} | ${mdCell(failure.field)} | ${mdCell(failure.ref)} | ${mdCell(failure.message)} |`);
      }
      lines.push('');
    }
  }

  lines.push('## 6. 结构校验');
  lines.push('');
  lines.push('| 检查 | 结果 |');
  lines.push('| --- | --- |');
  for (const [name, value] of Object.entries(report.checks)) {
    lines.push(`| ${mdCell(name)} | ${value ? 'PASS' : 'FAIL'} |`);
  }
  lines.push('');
  lines.push(...renderRules());
  lines.push(`**退出码：${summary.exitCode}**${summary.failures === 0 && summary.coverageMissing.total > 0 ? '（仅因覆盖缺失；证据失败 0）' : ''}`);
  return lines.join('\n');
}
