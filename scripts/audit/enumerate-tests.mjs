#!/usr/bin/env node
/**
 * 测试与截图全量盘点。
 *
 * 产物：
 * - docs/progress/functional-audit/inventory/test-inventory.json
 * - docs/progress/functional-audit/inventory/test-inventory.csv
 *
 * 方法：
 * - 单元/集成/真实链路：静态解析 test()/it() 声明（保留文件、1-based 行号、名称、todo/dynamic 标记）；
 * - 可选交叉核对：对本仓库根 vitest 配置执行 `pnpm exec vitest list`，只读列举、不执行用例；
 * - E2E：静态解析 tests/e2e/run.mjs 的 CHECK_MODULES 注册表、每个 check 的 meta 与 checker.check 调用点，
 *   不启动浏览器；
 * - 截图：枚举 tests/e2e/test-results 与 docs/progress/functional-audit/shots 下的 PNG 文件。
 *
 * 用法：node scripts/audit/enumerate-tests.mjs [--root <dir>] [--out-dir <dir>] [--no-cross-check]
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  AUDIT_REL,
  INVENTORY_REL,
  REPO_ROOT,
  buildCodeMask,
  extractTestDeclarations,
  lineAt,
  lineStartsOf,
  nowIso,
  parseCliArgs,
  pngDimensions,
  relativePath,
  resolveRootOption,
  stripAnsi,
  walkFiles,
  writeCsv,
  writeJson,
} from './audit-common.mjs';

const OUT_REL = INVENTORY_REL;
const E2E_RUNNER_REL = 'tests/e2e/run.mjs';
const SCREENSHOT_DIRS = ['tests/e2e/test-results', `${AUDIT_REL}/shots`];
const TEST_ROOTS = ['tests'];

function help() {
  console.log(
    [
      '用法：node scripts/audit/enumerate-tests.mjs [选项]',
      '',
      '选项：',
      '  --root <dir>       仓库根目录（默认脚本所在仓库）',
      '  --out-dir <dir>    输出目录（默认 docs/progress/functional-audit/inventory）',
      '  --no-cross-check   跳过 `pnpm exec vitest list` 交叉核对',
      '  --help             显示帮助',
    ].join('\n'),
  );
}

function discoverTestRoots(root) {
  const roots = [];
  for (const group of ['packages', 'apps']) {
    const base = path.join(root, group);
    if (!fs.existsSync(base)) continue;
    for (const entry of fs.readdirSync(base, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      for (const sub of ['src', 'test']) {
        const candidate = path.join(base, entry.name, sub);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) roots.push(candidate);
      }
    }
  }
  for (const relative of TEST_ROOTS) {
    const absolute = path.join(root, relative);
    if (fs.existsSync(absolute)) roots.push(absolute);
  }
  return roots;
}

function classifyTest(relative) {
  if (relative.startsWith('tests/security/') && relative.endsWith('.real.test.ts')) {
    return { category: 'real-link', suite: 'security-real' };
  }
  if (relative.startsWith('tests/security/')) return { category: 'security-unit', suite: 'security-checklist' };
  if (relative.startsWith('tests/integration/')) return { category: 'integration', suite: 'cross-package' };
  if (/\/test\/integration\//u.test(relative)) return { category: 'integration', suite: relative.startsWith('apps/') ? 'api' : 'backend' };
  if (/\/test\/media\//u.test(relative)) return { category: 'integration', suite: 'backend-media' };
  if (/\/test\/contract\//u.test(relative)) return { category: 'contract', suite: 'shared-contract' };
  if (relative.startsWith('tests/unit/') || /\/test\/unit\//u.test(relative)) return { category: 'unit', suite: 'package-unit' };
  if (/(^|\/)src\//u.test(relative)) return { category: 'unit', suite: 'co-located' };
  return { category: 'other', suite: 'other' };
}

function areaOf(relative) {
  const parts = relative.split('/');
  if (parts[0] === 'tests') {
    if (parts[1] === 'security' && parts[2]) return `tests/security/${parts[2]}`;
    return `tests/${parts[1] ?? ''}`.replace(/\/$/u, '');
  }
  return `${parts[0]}/${parts[1] ?? ''}`;
}

function collectTests(root) {
  const files = [];
  for (const testRoot of discoverTestRoots(root)) {
    for (const absolute of walkFiles(testRoot, { match: (file) => /\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/iu.test(file) })) {
      files.push(absolute);
    }
  }
  const unique = [...new Set(files)].sort((a, b) => a.localeCompare(b));
  return unique.map((absolute) => {
    const relative = relativePath(root, absolute);
    const text = fs.readFileSync(absolute, 'utf8');
    const declarations = extractTestDeclarations(text);
    const classification = classifyTest(relative);
    const cases = declarations.tests.map((test) => ({
      name: test.name,
      line: test.line,
      callee: test.callee,
      modifiers: test.modifiers,
      todo: test.todo,
      skip: test.skip,
      only: test.only,
      dynamic: test.dynamic,
    }));
    return {
      file: relative,
      category: classification.category,
      suite: classification.suite,
      area: areaOf(relative),
      lineCount: text === '' ? 0 : text.split(/\r\n|\r|\n/u).length,
      testCount: cases.length,
      executableCount: cases.filter((test) => !test.todo).length,
      todoCount: cases.filter((test) => test.todo).length,
      dynamicCount: cases.filter((test) => test.dynamic).length,
      describeCount: declarations.describes.length,
      describes: declarations.describes.map((describe) => ({ name: describe.name, line: describe.line })),
      cases,
    };
  });
}

function importTable(text) {
  const mask = buildCodeMask(text);
  const imports = new Map();
  const pattern = /import\s+\*\s+as\s+(\w+)\s+from\s+['"]([^'"]+)['"]/gu;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    if (!mask[match.index]) continue;
    imports.set(match[1], match[2]);
  }
  return imports;
}

function parseArrayLiteral(text, variable) {
  const pattern = new RegExp(`const\\s+${variable}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*;`, 'u');
  const match = text.match(pattern);
  if (!match) return [];
  return match[1]
    .split(',')
    .map((part) => part.trim())
    .filter((part) => /^\w+$/u.test(part));
}

function parseMeta(text) {
  const startPattern = /export\s+const\s+meta\s*=\s*\{/u;
  const match = startPattern.exec(text);
  if (!match) return null;
  const open = text.indexOf('{', match.index);
  const mask = buildCodeMask(text);
  let depth = 0;
  let close = -1;
  for (let index = open; index < text.length; index += 1) {
    if (!mask[index]) continue;
    if (text[index] === '{') depth += 1;
    else if (text[index] === '}') {
      depth -= 1;
      if (depth === 0) {
        close = index;
        break;
      }
    }
  }
  if (close < 0) return null;
  const body = text.slice(open + 1, close);
  const stringField = (name) => {
    const field = body.match(new RegExp(`${name}\\s*:\\s*(['"\`])([\\s\\S]*?)\\1`, 'u'));
    return field ? field[2] : null;
  };
  const booleanField = (name) => {
    const field = body.match(new RegExp(`${name}\\s*:\\s*(true|false)`, 'u'));
    return field ? field[1] === 'true' : undefined;
  };
  return {
    name: stringField('name'),
    title: stringField('title'),
    heavy: booleanField('heavy'),
    needsBrowser: booleanField('needsBrowser'),
    needsBuild: booleanField('needsBuild'),
    line: lineAt(lineStartsOf(text), match.index),
  };
}

function assertionLines(text, pattern) {
  const mask = buildCodeMask(text);
  const starts = lineStartsOf(text);
  const lines = [];
  const regex = new RegExp(pattern, 'gu');
  let match;
  while ((match = regex.exec(text)) !== null) {
    if (!mask[match.index]) continue;
    lines.push(lineAt(starts, match.index));
  }
  return lines;
}

function collectE2E(root) {
  const runnerAbsolute = path.join(root, E2E_RUNNER_REL);
  if (!fs.existsSync(runnerAbsolute)) {
    return {
      runner: E2E_RUNNER_REL,
      defaultChecks: [],
      registry: [],
      checks: [],
      errors: [`缺少 E2E 入口：${E2E_RUNNER_REL}`],
    };
  }
  const runnerText = fs.readFileSync(runnerAbsolute, 'utf8');
  const imports = importTable(runnerText);
  const registry = parseArrayLiteral(runnerText, 'CHECK_MODULES');
  const defaultChecks = parseArrayLiteral(runnerText, 'DEFAULT_CHECKS');
  const checks = [];
  const errors = [];
  const names = new Set();
  for (const moduleName of registry) {
    const importPath = imports.get(moduleName);
    if (!importPath) {
      errors.push(`注册了 ${moduleName}，但 run.mjs 没有对应 import * as 声明`);
      continue;
    }
    const absolute = path.resolve(path.dirname(runnerAbsolute), importPath);
    const relative = relativePath(root, absolute);
    if (!fs.existsSync(absolute)) {
      errors.push(`check 源文件不存在：${relative}`);
      continue;
    }
    const text = fs.readFileSync(absolute, 'utf8');
    const meta = parseMeta(text);
    if (!meta || !meta.name) {
      errors.push(`${relative} 缺少可静态解析的 meta.name`);
      continue;
    }
    if (names.has(meta.name)) errors.push(`check 名称重复：${meta.name}`);
    names.add(meta.name);
    checks.push({
      name: meta.name,
      module: moduleName,
      title: meta.title ?? '',
      file: relative,
      heavy: meta.heavy ?? false,
      needsBrowser: meta.needsBrowser ?? true,
      needsBuild: meta.needsBuild ?? false,
      metaLine: meta.line,
      assertions: assertionLines(text, 'checker\\.check\\s*\\(').length,
      assertionLines: assertionLines(text, 'checker\\.check\\s*\\('),
      skips: assertionLines(text, 'checker\\.skip\\s*\\(').length,
      screenshotCalls: assertionLines(text, '\\bscreenshot\\s*\\(').length,
    });
  }
  const unusedImports = [...imports.keys()].filter((name) => !registry.includes(name));
  return {
    runner: E2E_RUNNER_REL,
    defaultChecks,
    registry,
    checks,
    unusedImports,
    errors,
  };
}

function collectScreenshots(root) {
  const records = [];
  for (const relativeDir of SCREENSHOT_DIRS) {
    const absoluteDir = path.join(root, relativeDir);
    for (const absolute of walkFiles(absoluteDir, { match: (file) => /\.png$/iu.test(file), excludeDirs: new Set() })) {
      const relative = relativePath(root, absolute);
      const size = pngDimensions(absolute);
      records.push({
        path: relative,
        area: relativeDir,
        bytes: fs.statSync(absolute).size,
        width: size.width,
        height: size.height,
      });
    }
  }
  records.sort((a, b) => a.path.localeCompare(b.path));
  return records;
}

function runVitestList(root) {
  const startedAt = Date.now();
  const result = spawnSync('pnpm exec vitest list --config vitest.config.ts', {
    cwd: root,
    encoding: 'utf8',
    timeout: 60_000,
    shell: true,
    windowsHide: true,
  });
  const elapsedMs = Date.now() - startedAt;
  if (result.error) {
    return { status: 'unavailable', error: result.error.message, elapsedMs };
  }
  if (result.status !== 0) {
    return {
      status: 'failed',
      exitCode: result.status,
      error: stripAnsi(result.stderr || result.stdout || '').slice(0, 500),
      elapsedMs,
    };
  }
  const lines = stripAnsi(result.stdout ?? '')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.includes(' > '));
  const files = new Set(lines.map((line) => line.split(' > ')[0]));
  return {
    status: 'ok',
    command: 'pnpm exec vitest list --config vitest.config.ts',
    listedTests: lines.length,
    listedFiles: files.size,
    elapsedMs,
  };
}

function summarize(tests, e2e, screenshots) {
  const byCategory = {};
  const byArea = {};
  let total = 0;
  let executable = 0;
  let todo = 0;
  let dynamic = 0;
  let describes = 0;
  for (const file of tests) {
    total += file.testCount;
    executable += file.executableCount;
    todo += file.todoCount;
    dynamic += file.dynamicCount;
    describes += file.describeCount;
    byCategory[file.category] = byCategory[file.category] ?? { files: 0, tests: 0, executable: 0, todo: 0 };
    byCategory[file.category].files += 1;
    byCategory[file.category].tests += file.testCount;
    byCategory[file.category].executable += file.executableCount;
    byCategory[file.category].todo += file.todoCount;
    byArea[file.area] = byArea[file.area] ?? { files: 0, tests: 0 };
    byArea[file.area].files += 1;
    byArea[file.area].tests += file.testCount;
  }
  return {
    testFiles: tests.length,
    tests: total,
    executableTests: executable,
    todoTests: todo,
    dynamicTestNames: dynamic,
    describes,
    byCategory,
    byArea,
    e2eChecks: e2e.checks.length,
    e2eAssertions: e2e.checks.reduce((sum, check) => sum + check.assertions, 0),
    screenshots: screenshots.length,
    screenshotsByArea: screenshots.reduce((accumulator, screenshot) => {
      accumulator[screenshot.area] = (accumulator[screenshot.area] ?? 0) + 1;
      return accumulator;
    }, {}),
  };
}

function crossCheckUnit(root, tests, options) {
  if (options['no-cross-check']) return { status: 'skipped', reason: '--no-cross-check' };
  if (path.resolve(root) !== path.resolve(REPO_ROOT)) return { status: 'skipped', reason: '非默认仓库根目录' };
  const listed = runVitestList(root);
  if (listed.status !== 'ok') return listed;
  const unitFiles = tests.filter(
    (file) => /^(?:packages|apps)\/[^/]+\/src\/.+\.test\.ts$/u.test(file.file) || /^tests\/unit\/.+\.test\.ts$/u.test(file.file),
  );
  const staticNonTodo = unitFiles.reduce((sum, file) => sum + file.executableCount, 0);
  const staticDynamic = unitFiles.reduce((sum, file) => sum + file.dynamicCount, 0);
  const delta = listed.listedTests - staticNonTodo;
  let status = 'mismatch';
  if (delta === 0) status = 'match';
  else if (delta > 0 && delta <= staticDynamic + 5) status = 'explained-by-dynamic';
  return {
    ...listed,
    status,
    staticUnitFiles: unitFiles.length,
    staticNonTodoDeclarations: staticNonTodo,
    staticDynamicDeclarations: staticDynamic,
    delta,
    note:
      '根 vitest 配置只 include *.test.ts；.test.tsx 与动态注册不会出现在 list 输出中。' +
      '静态清单保留每个声明 1 条，不伪造运行时展开数量。',
  };
}

function writeInventory(root, outDir, options) {
  const tests = collectTests(root);
  const e2e = collectE2E(root);
  const screenshots = collectScreenshots(root);
  const summary = summarize(tests, e2e, screenshots);
  const crossCheck = crossCheckUnit(root, tests, options);

  const e2eValidation = {
    ok: e2e.errors.length === 0 && e2e.checks.length === e2e.registry.length,
    errors: e2e.errors,
    registryCount: e2e.registry.length,
    checkCount: e2e.checks.length,
    unusedImports: e2e.unusedImports,
    registeredWithoutImport: e2e.registry.filter((name) => !e2e.checks.some((check) => check.module === name)),
  };

  const inventory = {
    meta: {
      schemaVersion: 1,
      generatedAt: nowIso(),
      script: 'scripts/audit/enumerate-tests.mjs',
      command: 'node scripts/audit/enumerate-tests.mjs',
      repoRoot: '.',
      method: {
        tests: '静态解析 test()/it() 声明（buildCodeMask + 字面量提取，不执行测试）',
        e2e: '静态解析 tests/e2e/run.mjs 的 CHECK_MODULES、check meta 与 checker.check 调用点（不启动浏览器）',
        screenshots: '枚举 tests/e2e/test-results 与 docs/progress/functional-audit/shots 下的 PNG',
      },
      limitations: [
        'it.each / 循环内动态注册只记 1 个声明，dynamic=true 标记；不展开运行时用例数。',
        '跨文件 describe 层级不重建；测试名按声明行保留。',
        'E2E 断言数为 checker.check( 调用点静态计数，不评估条件分支或循环。',
        '未运行 E2E 浏览器检查；截图只盘点现有文件，不判断截图内容。',
      ],
      scope: {
        testGlobs: [
          'packages/*/src/**/*.test.ts(x)',
          'apps/*/src/**/*.test.ts(x)',
          'packages/*/test/**/*.test.ts',
          'apps/*/test/**/*.test.ts',
          'tests/**/*.test.ts',
          'tests/**/*.spec.ts',
          'tests/security/**/*.real.test.ts',
        ],
        e2eRunner: E2E_RUNNER_REL,
        screenshotDirs: SCREENSHOT_DIRS,
      },
    },
    summary,
    crossCheck,
    e2e: {
      ...e2e,
      validation: e2eValidation,
    },
    screenshots,
    tests,
  };

  const jsonFile = path.join(outDir, 'test-inventory.json');
  writeJson(jsonFile, inventory);

  const csvRows = [];
  for (const file of tests) {
    for (const test of file.cases) {
      csvRows.push([
        'TEST',
        file.file,
        file.category,
        file.area,
        test.name ?? '',
        String(test.line),
        `callee=${test.callee};modifiers=${test.modifiers};todo=${test.todo};dynamic=${test.dynamic}`,
      ]);
    }
  }
  for (const check of e2e.checks) {
    csvRows.push([
      'E2E_CHECK',
      check.file,
      'e2e',
      'tests/e2e',
      check.name,
      String(check.metaLine ?? ''),
      `title=${check.title};assertions=${check.assertions};heavy=${check.heavy};needsBrowser=${check.needsBrowser};needsBuild=${check.needsBuild}`,
    ]);
  }
  for (const screenshot of screenshots) {
    csvRows.push([
      'SCREENSHOT',
      screenshot.path,
      'screenshot',
      screenshot.area,
      path.basename(screenshot.path),
      '',
      `bytes=${screenshot.bytes};width=${screenshot.width ?? ''};height=${screenshot.height ?? ''}`,
    ]);
  }
  const csvFile = path.join(outDir, 'test-inventory.csv');
  writeCsv(csvFile, ['recordType', 'file', 'category', 'area', 'name', 'line', 'detail'], csvRows);

  console.log(`[enumerate-tests] 测试文件 ${summary.testFiles} 个，声明 ${summary.tests} 条（可执行 ${summary.executableTests}，todo ${summary.todoTests}）`);
  console.log(`[enumerate-tests] E2E check ${summary.e2eChecks} 个，静态断言 ${summary.e2eAssertions} 条`);
  console.log(`[enumerate-tests] 截图 ${summary.screenshots} 张`);
  console.log(`[enumerate-tests] 输出 ${relativePath(root, jsonFile)} / ${relativePath(root, csvFile)}`);
  if (crossCheck.status === 'ok' || crossCheck.status === 'match' || crossCheck.status === 'explained-by-dynamic') {
    console.log(
      `[enumerate-tests] vitest list 交叉核对：${crossCheck.listedTests} 条，静态非 todo ${crossCheck.staticNonTodoDeclarations} 条，delta=${crossCheck.delta}（${crossCheck.status}）`,
    );
  } else {
    console.log(`[enumerate-tests] vitest list 交叉核对：${crossCheck.status}${crossCheck.reason ? `（${crossCheck.reason}）` : ''}`);
  }
  if (!e2eValidation.ok) {
    console.error(`[enumerate-tests] E2E 注册表校验失败：${e2eValidation.errors.join('；')}`);
    return 1;
  }
  return 0;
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
    : path.join(root, OUT_REL);
  try {
    return writeInventory(root, outDir, options);
  } catch (error) {
    console.error(`[enumerate-tests] 失败：${error.stack ?? error.message}`);
    return 1;
  }
}

process.exitCode = main();
