#!/usr/bin/env node
/**
 * Clay Library 构建验证（`@guiwei/clay-library`）。
 *
 * 校验：① 构建可运行且退出 0；② 两次构建产物（manifest + build/ir/*.json）字节一致（确定性）；
 * ③ manifest 结构/版本向量/buildHash/libraryVersion 合法；④ 21 个 canonical 形状齐全；
 * ⑤ 可选：与原型/历史 `irHash` 对拍（CLAY_PROTO_HASHES 或 --proto-hashes=<file>）。
 *
 * 用法：
 *   node scripts/clay/verify-library.mjs [--json] [--proto-hashes=<path>]
 *   退出码：0=PASS，1=FAIL，2=BLOCKED（library/共享契约未构建或构建脚本缺失）
 *
 * 约定：脚本不修改其它包、不自行编译；构建入口必须已由 `pnpm --filter @guiwei/clay-library build` 生成，
 * 共享契约版本向量从 `@guiwei/shared` 构建产物读取（前置 `pnpm --filter @guiwei/shared build`）。
 * 版本期望值不在本脚本内重复硬编码：manifest 的版本向量必须等于共享契约的当前常量。
 * 权威设计：docs/progress/ai-clay-codegen/full-design/03-content-system.md §4.5/§4.6/§10、
 *          docs/progress/ai-clay-codegen/implementation/06-generation-ai.md §14.3。
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LIBRARY_DIR = join(REPO_ROOT, 'packages', 'clay-library');
const SHARED_CONTRACT_PATH = join(REPO_ROOT, 'packages', 'shared', 'dist', 'schemas', 'clay-ir.js');
const BUILD_TIMEOUT_MS = 10 * 60_000;
const CANONICAL_SHAPES = [
  'box', 'basket', 'bottle', 'jar', 'can', 'book', 'books', 'clothes', 'hangerShirt',
  'shoe', 'bag', 'plant', 'camera', 'headlamp', 'battery', 'thermos', 'dish', 'toy',
  'tool', 'folder', 'passport',
];

/**
 * 读取共享契约的当前版本向量。
 *
 * 唯一来源是 `@guiwei/shared` 的构建产物；脚本不解析源码、不复制版本字面量。
 * 返回 null 表示共享包未构建或产物不可读，由 `run()` 统一报 BLOCKED。
 */
async function loadContractVersions() {
  if (!existsSync(SHARED_CONTRACT_PATH)) return null;
  try {
    const contract = await import(pathToFileURL(SHARED_CONTRACT_PATH).href);
    return {
      kitVersion: contract.CLAY_KIT_VERSION,
      irVersion: contract.CLAY_IR_VERSION,
      compilerVersion: contract.CLAY_COMPILER_VERSION,
      sandboxVersion: contract.SANDBOX_VERSION,
      presetVersion: contract.CLAY_PRESET_VERSION,
      viewSetVersion: contract.VIEW_SET_VERSION,
    };
  } catch {
    return null;
  }
}

/** 共享契约版本向量（模块加载时读取一次，保证整个运行使用同一份期望值）。 */
const CONTRACT_VERSIONS = await loadContractVersions();

/** 输出 JSON（stdout）与可选中文摘要（stderr）。 */
function emit(payload) {
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }
  process.stderr.write(`clay library 验证：${payload.status}\n`);
  if (payload.reason) process.stderr.write(`原因：${payload.reason}\n`);
  for (const check of payload.checks ?? []) {
    process.stderr.write(`  ${check.pass ? 'PASS' : 'FAIL'} ${check.name}${check.detail ? `：${check.detail}` : ''}\n`);
  }
  if (payload.blockers?.length) {
    process.stderr.write('阻塞：\n');
    for (const blocker of payload.blockers) process.stderr.write(`  - ${blocker}\n`);
  }
  process.stderr.write(payload.ok ? '结论：PASS\n' : `结论：${payload.status}\n`);
}

/** 计算文件 sha256。 */
function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** 递归列出某目录下的文件（相对路径 → 绝对路径）。 */
function listFiles(dir) {
  const result = new Map();
  if (!existsSync(dir)) return result;
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) result.set(relative(dir, full).split('\\').join('/'), full);
    }
  };
  walk(dir);
  return result;
}

/** 找到构建入口（构建产物优先）。 */
function findBuildEntry() {
  const candidates = [
    join(LIBRARY_DIR, 'dist', 'build.js'),
    join(LIBRARY_DIR, 'dist', 'build.mjs'),
    join(LIBRARY_DIR, 'scripts', 'build.mjs'),
  ];
  return candidates.find((path) => existsSync(path) && statSync(path).isFile()) ?? null;
}

/** 找到 manifest 产物路径。 */
function findManifestPath() {
  if (typeof process.env.CLAY_LIBRARY_MANIFEST === 'string' && process.env.CLAY_LIBRARY_MANIFEST.length > 0) {
    const path = resolve(process.env.CLAY_LIBRARY_MANIFEST);
    return existsSync(path) ? path : null;
  }
  const candidates = [
    join(LIBRARY_DIR, 'build', 'library.manifest.json'),
    join(LIBRARY_DIR, 'build', 'manifest.json'),
    join(LIBRARY_DIR, 'dist', 'library.manifest.json'),
    join(LIBRARY_DIR, 'library.manifest.json'),
    join(LIBRARY_DIR, 'build', 'manifest', 'library.manifest.json'),
  ];
  return candidates.find((path) => existsSync(path) && statSync(path).isFile()) ?? null;
}

/** 一次构建并返回产物快照（构建失败返回错误信息）。 */
function buildOnce() {
  const entry = findBuildEntry();
  if (entry === null) {
    return { ok: false, blocked: true, reason: '构建入口不存在（packages/clay-library/dist/build.js 或 scripts/build.mjs）' };
  }
  const startedAt = Date.now();
  const result = spawnSync(process.execPath, [entry], {
    cwd: LIBRARY_DIR,
    env: { ...process.env, NODE_ENV: 'production', LANG: 'C' },
    timeout: BUILD_TIMEOUT_MS,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  const durationMs = Date.now() - startedAt;
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  if (result.error !== undefined) {
    return { ok: false, blocked: false, reason: `构建无法执行：${result.error.message}`, stdout, stderr, durationMs };
  }
  if (result.status !== 0) {
    const combined = `${stdout}\n${stderr}`;
    const moduleMissing = /ERR_MODULE_NOT_FOUND|Cannot find package|Cannot find module|MODULE_NOT_FOUND/u.test(combined);
    const dependencyIncomplete = /基础包未完成|未导出\s*compile|未实现|implementation in progress|not implemented|compileRecipe/iu.test(combined);
    const blocked = moduleMissing || dependencyIncomplete;
    return {
      ok: false,
      blocked,
      reason: blocked
        ? `clay-library 依赖包未就绪：${stderr.trim().slice(-300) || '构建依赖未完成'}`
        : `构建退出码 ${String(result.status)}`,
      stdout: stdout.slice(-4_000),
      stderr: stderr.slice(-4_000),
      durationMs,
    };
  }
  const manifestPath = findManifestPath();
  if (manifestPath === null) {
    return { ok: false, blocked: false, reason: '构建成功但未找到 manifest（build/library.manifest.json）', stdout: stdout.slice(-2_000), stderr: stderr.slice(-2_000), durationMs };
  }
  const buildDir = existsSync(join(LIBRARY_DIR, 'dist', 'ir')) ? join(LIBRARY_DIR, 'dist') : join(LIBRARY_DIR, 'build');
  const irFiles = listFiles(join(buildDir, 'ir'));
  const snapshot = new Map();
  snapshot.set('manifest', sha256File(manifestPath));
  for (const [name, path] of [...irFiles.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    snapshot.set(`ir/${name}`, sha256File(path));
  }
  return { ok: true, blocked: false, manifestPath, snapshot, durationMs, stdout, stderr };
}

/** 比较两次快照，返回差异列表。 */
function diffSnapshots(first, second) {
  const differences = [];
  const keys = new Set([...first.keys(), ...second.keys()]);
  for (const key of [...keys].sort()) {
    if (first.get(key) === undefined) differences.push(`${key}：第二次新增`);
    else if (second.get(key) === undefined) differences.push(`${key}：第二次缺失`);
    else if (first.get(key) !== second.get(key)) differences.push(`${key}：hash 不一致`);
  }
  return differences;
}

/** 读取并校验 manifest。 */
function verifyManifest(manifestPath, expectedVersions) {
  const checks = [];
  let manifest = null;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    checks.push({ name: 'manifest 可解析为 JSON', pass: true, detail: manifestPath });
  } catch (error) {
    return { checks: [{ name: 'manifest 可解析为 JSON', pass: false, detail: error instanceof Error ? error.message : String(error) }], manifest: null };
  }

  const check = (name, pass, detail) => checks.push({ name, pass, detail: detail ?? '' });
  check('format=guiwei.clay.library-manifest', manifest.format === 'guiwei.clay.library-manifest', String(manifest.format));
  check('version=1', manifest.version === 1, String(manifest.version));
  const buildHash = String(manifest.buildHash ?? '');
  check('buildHash 为 12 位 hex', /^[0-9a-f]{12}$/u.test(buildHash), buildHash || '空');
  const packageVersion = String(manifest.packageVersion ?? '');
  const libraryVersion = String(manifest.libraryVersion ?? '');
  check(
    'libraryVersion = packageVersion-buildHash',
    packageVersion.length > 0 && libraryVersion === `${packageVersion}-${buildHash}`,
    libraryVersion,
  );
  const versions = manifest.versions ?? {};
  const requiredVersionKeys = ['kitVersion', 'irVersion', 'compilerVersion', 'sandboxVersion', 'cuesVersion', 'presetVersion', 'viewSetVersion'];
  const missingVersionKeys = requiredVersionKeys.filter((key) => versions[key] === undefined || versions[key] === null);
  check('版本向量七键齐全', missingVersionKeys.length === 0, missingVersionKeys.length === 0 ? 'ok' : `缺 ${missingVersionKeys.join(',')}`);
  for (const [key, expected] of Object.entries(expectedVersions)) {
    check(`${key}=${expected}`, versions[key] === expected, String(versions[key]));
  }

  const models = Array.isArray(manifest.models) ? manifest.models : [];
  check('models 非空', models.length > 0, `models=${models.length}`);
  const canonical = models.filter((model) => model && model.role === 'canonical');
  const canonicalShapes = new Set(canonical.map((model) => String(model.shape ?? '')));
  const missingShapes = CANONICAL_SHAPES.filter((shape) => !canonicalShapes.has(shape));
  check('21 canonical 形状齐全', missingShapes.length === 0, missingShapes.length === 0 ? '21/21' : `缺 ${missingShapes.join(',')}`);
  check('canonical 数量=21', canonical.length === 21, `canonical=${canonical.length}`);
  const fields = ['sourceHash', 'irHash', 'ir', 'stats', 'golden'];
  const fieldIssues = [];
  for (const model of canonical) {
    for (const field of fields) {
      const pendingGolden = field === 'golden' && model.golden === null && model.goldenStatus === 'pending';
      if (!pendingGolden && (model[field] === undefined || model[field] === null)) fieldIssues.push(`${model.modelId ?? model.shape}.${field}`);
    }
  }
  check('canonical 元数据字段齐全', fieldIssues.length === 0, fieldIssues.slice(0, 5).join('；') || 'ok');
  const shaPattern = /^[0-9a-f]{64}$/u;
  const badHashes = canonical.filter((model) => !shaPattern.test(String(model.sourceHash ?? '')) || !shaPattern.test(String(model.irHash ?? '')));
  check('canonical hash 为 64 位 hex', badHashes.length === 0, badHashes.slice(0, 3).map((model) => model.modelId).join(',') || 'ok');

  return { checks, manifest };
}

/** 可选：与原型/历史 irHash 对拍。 */
function verifyPrototypeHashes(manifest) {
  const arg = process.argv.find((value) => value.startsWith('--proto-hashes='));
  const path = arg !== undefined ? resolve(arg.slice('--proto-hashes='.length)) : (process.env.CLAY_PROTO_HASHES ? resolve(process.env.CLAY_PROTO_HASHES) : null);
  if (path === null) {
    return { status: 'skipped', checks: [{ name: '原型 hash 对拍', pass: true, detail: '未提供 CLAY_PROTO_HASHES/--proto-hashes，跳过' }] };
  }
  if (!existsSync(path)) {
    return { status: 'failed', checks: [{ name: '原型 hash 对拍', pass: false, detail: `文件不存在：${path}` }] };
  }
  let reference = null;
  try {
    reference = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    return { status: 'failed', checks: [{ name: '原型 hash 对拍', pass: false, detail: `JSON 解析失败：${error instanceof Error ? error.message : String(error)}` }] };
  }
  const models = Array.isArray(manifest?.models) ? manifest.models : [];
  const mismatches = [];
  let compared = 0;
  for (const model of models) {
    const expected = reference[model.modelId]?.irHash ?? reference[model.shape]?.irHash ?? reference[model.shape];
    if (typeof expected !== 'string') continue;
    compared += 1;
    if (expected !== model.irHash) mismatches.push(`${model.modelId ?? model.shape}: 期望 ${expected.slice(0, 12)}… 实际 ${String(model.irHash).slice(0, 12)}…`);
  }
  return {
    status: compared > 0 && mismatches.length === 0 ? 'compared' : 'failed',
    checks: [{
      name: '原型 hash 对拍',
      pass: compared > 0 && mismatches.length === 0,
      detail: compared === 0 ? `参考文件无可对比 modelId（${path}）` : mismatches.length === 0 ? `比对 ${compared} 条一致` : mismatches.slice(0, 3).join('；'),
    }],
  };
}

/** 运行完整验证。 */
function run() {
  const startedAt = Date.now();
  if (CONTRACT_VERSIONS === null) {
    return {
      ok: false,
      status: 'BLOCKED',
      reason: '共享契约未构建或不可读（packages/shared/dist/schemas/clay-ir.js）',
      blockers: ['先运行 pnpm --filter @guiwei/shared build（或 pnpm -w typecheck）生成共享契约产物'],
      checks: [],
      durationMs: Date.now() - startedAt,
    };
  }
  const packageJsonPath = join(LIBRARY_DIR, 'package.json');
  if (!existsSync(packageJsonPath)) {
    return {
      ok: false,
      status: 'BLOCKED',
      reason: 'packages/clay-library/package.json 不存在',
      blockers: ['packages/clay-library 包缺失'],
      checks: [],
      durationMs: Date.now() - startedAt,
    };
  }
  const buildEntry = findBuildEntry();
  if (buildEntry === null) {
    return {
      ok: false,
      status: 'BLOCKED',
      reason: 'clay-library 未构建',
      blockers: [
        '缺少构建入口：packages/clay-library/dist/build.js（先运行 pnpm --filter @guiwei/clay-library build）',
      ],
      checks: [],
      durationMs: Date.now() - startedAt,
    };
  }

  const checks = [];
  const first = buildOnce();
  if (!first.ok) {
    return {
      ok: false,
      status: first.blocked ? 'BLOCKED' : 'FAIL',
      reason: first.reason,
      buildEntry,
      blockers: first.blocked ? [first.reason, '先完成 pnpm install 与依赖包构建（clay-kit/clay-compiler），再重跑本脚本'] : [],
      checks: [{ name: '首次构建', pass: false, detail: first.reason }],
      stdoutTail: first.stdout?.slice(-1_000),
      stderrTail: first.stderr?.slice(-2_000),
      durationMs: Date.now() - startedAt,
    };
  }
  checks.push({ name: '首次构建', pass: true, detail: `${first.durationMs}ms ${first.manifestPath}` });

  const second = buildOnce();
  if (!second.ok) {
    checks.push({ name: '第二次构建', pass: false, detail: second.reason });
    return {
      ok: false,
      status: second.blocked ? 'BLOCKED' : 'FAIL',
      reason: second.reason,
      buildEntry,
      checks,
      blockers: second.blocked ? [second.reason] : [],
      durationMs: Date.now() - startedAt,
    };
  }
  checks.push({ name: '第二次构建', pass: true, detail: `${second.durationMs}ms` });

  const differences = diffSnapshots(first.snapshot, second.snapshot);
  checks.push({
    name: '两次构建字节一致（manifest+IR）',
    pass: differences.length === 0,
    detail: differences.length === 0 ? `${first.snapshot.size} 个文件` : differences.slice(0, 5).join('；'),
  });

  const verified = verifyManifest(first.manifestPath, CONTRACT_VERSIONS);
  checks.push(...verified.checks);
  const prototype = verifyPrototypeHashes(verified.manifest);
  checks.push(...prototype.checks);

  const ok = checks.every((check) => check.pass);
  return {
    ok,
    status: ok ? 'PASS' : 'FAIL',
    libraryVersion: verified.manifest?.libraryVersion ?? null,
    buildHash: verified.manifest?.buildHash ?? null,
    buildEntry,
    manifestPath: first.manifestPath,
    canonical: {
      expected: CANONICAL_SHAPES.length,
      found: Array.isArray(verified.manifest?.models) ? verified.manifest.models.filter((model) => model?.role === 'canonical').length : 0,
    },
    determinism: { runs: 2, identical: differences.length === 0, files: first.snapshot.size },
    prototypeCompare: prototype.status,
    checks,
    durationMs: Date.now() - startedAt,
  };
}

const result = run();
emit(result);
process.exit(result.status === 'PASS' ? 0 : result.status === 'BLOCKED' ? 2 : 1);
