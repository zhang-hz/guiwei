#!/usr/bin/env node
/**
 * 审查工具自测：用临时假仓库验证校验器/聚合器的正向与负向路径。
 *
 * 不读取真实清单，不写仓库内业务文件；临时目录在结束后删除。
 * 用法：node scripts/audit/selftest.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { SCRIPT_DIR, extractTestDeclarations, testTitleAppears } from './audit-common.mjs';

const VALID_MATRIX = {
  schemaVersion: 1,
  rows: [
    {
      uiId: 'UI-0001',
      status: 'OK',
      domain: 'feature',
      handlerApi: ['apps/web/src/Feature.tsx:6（保存按钮；旧注释）'],
      api: 'N/A（纯客户端保存）',
      backend: 'N/A',
      functionalEvidence: ['apps/web/src/Feature.test.ts::保存后刷新列表'],
      uiEvidence: ['apps/web/src/Feature.tsx:12'],
      screenshots: ['tests/e2e/test-results/smoke.png'],
      notes: '纯客户端保存，无网络端点。',
    },
    {
      uiId: 'UI-0002',
      status: 'UNCHECKED',
      uiEvidenceNote: '未审查：测试环境缺登录态',
    },
    {
      reqId: 'REQ-0001',
      status: 'OK',
      handlerApi: ['apps/web/src/Feature.tsx:6'],
      backend: ['packages/backend/src/routes.ts:8'],
      functionalEvidence: [{ path: 'apps/web/src/Feature.test.ts', line: 2, testName: '保存后刷新列表' }],
    },
    {
      reqId: 'REQ-0002',
      status: 'P1',
      boundarySource: 'docs/design/flows.md:10',
    },
  ],
};

const INVALID_MATRIX = {
  rows: [
    { id: 'UI-0001', status: 'OK' },
    { id: 'UI-0002', status: 'DONE' },
    { id: 'REQ-0002', status: 'P1', boundarySource: 'docs/design/flows.md:9999' },
    { id: 'REQ-0002', status: 'P1' },
    { id: 'REQ-9999', status: 'UNCHECKED' },
    {
      id: 'REQ-0001',
      status: 'OK',
      handlerApi: ['apps/web/src/missing.ts:1'],
      backend: ['packages/backend/src/routes.ts:8'],
      functionalEvidence: [{ path: 'apps/web/src/Feature.test.ts', line: 2, testName: '不存在的用例' }],
    },
  ],
};

const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function write(root, relative, content) {
  const absolute = path.join(root, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content, 'utf8');
}

function buildFixture(root) {
  write(
    root,
    'docs/progress/functional-audit/inventory/ui-inventory.json',
    JSON.stringify(
      {
        summary: { total: 2 },
        elements: [
          {
            id: 'UI-0001',
            file: 'apps/web/src/Feature.tsx',
            line: 12,
            screenHint: 'feature',
            elementName: 'SaveButton',
            kind: 'native',
            text: '保存',
          },
          {
            id: 'UI-0002',
            file: 'apps/web/src/Feature.tsx',
            line: 14,
            screenHint: 'feature',
            elementName: 'CancelButton',
            kind: 'native',
            text: '取消',
          },
        ],
      },
      null,
      2,
    ),
  );
  write(
    root,
    'docs/progress/functional-audit/inventory/req-inventory.json',
    JSON.stringify(
      {
        summary: { total: 2 },
        requirements: [
          {
            id: 'REQ-0001',
            title: '保存后列表刷新',
            category: 'requirement.FR',
            sourceKind: 'requirements',
            sourceFile: 'docs/design/flows.md',
            sourceLine: 5,
          },
          {
            id: 'REQ-0002',
            title: 'P1 边界',
            category: 'design.boundary',
            sourceKind: 'design-flow',
            sourceFile: 'docs/design/flows.md',
            sourceLine: 10,
          },
        ],
      },
      null,
      2,
    ),
  );

  const featureLines = Array.from({ length: 20 }, (_, index) => `// Feature line ${index + 1}`);
  write(root, 'apps/web/src/Feature.tsx', `${featureLines.join('\n')}\n`);
  write(root, 'packages/backend/src/routes.ts', `${Array.from({ length: 20 }, (_, index) => `// route line ${index + 1}`).join('\n')}\n`);
  write(root, 'docs/design/flows.md', `${Array.from({ length: 30 }, (_, index) => `# flow line ${index + 1}`).join('\n')}\n`);
  write(
    root,
    'apps/web/src/Feature.test.ts',
    ["import { it } from 'vitest';", "", "it('保存后刷新列表', () => {});", "it.todo('待补');", ''].join('\n'),
  );
  write(root, 'tests/e2e/test-results/smoke.png', Buffer.from(PNG_1X1, 'base64'));
  write(root, 'docs/progress/functional-audit/matrix/valid.json', JSON.stringify(VALID_MATRIX, null, 2));
}

function run(script, args, cwd) {
  const result = spawnSync(process.execPath, [path.join(SCRIPT_DIR, script), ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (result.error) throw result.error;
  return result;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function testStaticParser() {
  const source = [
    "describe('组', () => {",
    "  it('甲', () => {});",
    "  it.todo('乙');",
    "  it(name, () => {});",
    "  expect(value).test('不是测试声明');",
    "  test.each([1, 2])('丁 %s', () => {});",
    '});',
  ].join('\n');
  const declarations = extractTestDeclarations(source);
  assert.equal(declarations.describes.length, 1, 'describe 数量');
  assert.equal(declarations.tests.length, 4, 'test/it 声明数量（过滤 .test() 方法）');
  assert.deepEqual(
    declarations.tests.map((test) => test.name),
    ['甲', '乙', null, '丁 %s'],
  );
  assert.equal(declarations.tests[2].dynamic, true, '动态名称标记');
  assert.equal(testTitleAppears(source, '甲'), true, '静态名称匹配');
  assert.equal(testTitleAppears(source, '不存在'), false, '不存在名称');
  console.log('PASS 静态测试解析（含 it.todo / 动态名称 / test.each / .test() 过滤）');
}

function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'guiwei-audit-selftest-'));
  try {
    buildFixture(root);
    testStaticParser();

    const valid = run('validate-matrix.mjs', ['--root', root, '--out-dir', path.join(root, 'out'), '--quiet'], root);
    const validReport = readJson(path.join(root, 'out/validation.json'));
    if (valid.status !== 0) {
      console.error('正向校验失败明细：');
      console.error(JSON.stringify(validReport.failures, null, 2));
      console.error(JSON.stringify(validReport.summary, null, 2));
    }
    assert.equal(valid.status, 0, `正向校验应通过，实际 ${valid.status}\n${valid.stderr}`);
    assert.equal(validReport.summary.total.ui, 2);
    assert.equal(validReport.summary.total.req, 2);
    assert.equal(validReport.summary.covered.all, 4);
    assert.equal(validReport.summary.lostIds, 0);
    assert.equal(validReport.summary.duplicateIds, 0);
    assert.equal(validReport.summary.evidence.invalid, 0);
    assert.equal(validReport.summary.evidence.naRefs, 2, '显式 N/A 应单独计数');
    assert.equal(validReport.summary.evidence.testRefs, 2, 'testfile::用例名 与对象 testName 都应计入测试引用');
    assert.equal(validReport.summary.failures, 0);
    assert.equal(validReport.summary.status.ui.OK, 1);
    assert.equal(validReport.summary.status.ui.UNCHECKED, 1);
    assert.equal(validReport.summary.status.req.P1, 1);
    assert.equal(validReport.checks.requiredEvidenceValid, true);
    assert.equal(validReport.checks.p1BoundaryValid, true);
    assert.equal(validReport.checks.screenshotsValid, true);
    assert.equal(validReport.checks.testsValid, true);
    console.log('PASS 正向矩阵校验（OK / UNCHECKED / P1 / 测试名 / 截图）');

    const aggregate = run('aggregate.mjs', ['--root', root, '--out-dir', path.join(root, 'out')], root);
    assert.equal(aggregate.status, 0, `聚合应成功，实际 ${aggregate.status}\n${aggregate.stderr}`);
    const stats = readJson(path.join(root, 'out/coverage-stats.json'));
    assert.equal(stats.totals.ui.total, 2);
    assert.equal(stats.totals.ui.covered, 2);
    assert.equal(stats.totals.ui.status.OK, 1);
    assert.equal(stats.totals.ui.status.UNCHECKED, 1);
    assert.equal(stats.totals.req.total, 2);
    assert.equal(stats.totals.req.status.P1, 1);
    assert.ok(stats.byDomain.length >= 2, '按域统计应包含多个域');
    assert.ok(fs.existsSync(path.join(root, 'out/implementation-matrix.md')), '应生成全量矩阵 Markdown');
    const markdown = fs.readFileSync(path.join(root, 'out/implementation-matrix.md'), 'utf8');
    assert.ok(markdown.includes('UI-0001'), '矩阵应包含 UI 行');
    assert.ok(markdown.includes('REQ-0002'), '矩阵应包含 REQ 行');
    console.log('PASS 聚合器（全量 Markdown + 按域统计）');

    write(root, 'docs/progress/functional-audit/matrix/invalid.json', JSON.stringify(INVALID_MATRIX, null, 2));
    const invalid = run('validate-matrix.mjs', ['--root', root, '--out-dir', path.join(root, 'out'), '--quiet'], root);
    assert.equal(invalid.status, 1, '负向校验应返回 1');
    const invalidReport = readJson(path.join(root, 'out/validation.json'));
    const codes = new Set(invalidReport.failures.map((failure) => failure.code));
    for (const code of [
      'status.invalid',
      'evidence.missing',
      'evidence.file-missing',
      'evidence.test-name-missing',
      'evidence.line-out-of-range',
      'uiEvidence.missing',
      'id.duplicate',
      'id.unknown',
      'p1.boundary.missing',
    ]) {
      assert.ok(codes.has(code), `缺少失败码 ${code}，实际：${[...codes].join(', ')}`);
    }
    assert.ok(invalidReport.summary.failures > 0);
    assert.equal(invalidReport.checks.statusEnumValid, false);
    assert.equal(invalidReport.checks.idsUnique, false);
    assert.equal(invalidReport.checks.idsKnown, false);
    console.log('PASS 负向矩阵校验（非法状态 / 重复 / 未知 / 证据缺失 / 测试名 / 行号 / P1 边界）');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log('SELFTEST PASS');
}

try {
  main();
} catch (error) {
  console.error(`SELFTEST FAIL：${error.stack ?? error.message}`);
  process.exitCode = 1;
}
