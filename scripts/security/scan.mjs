#!/usr/bin/env node
/**
 * 供应链安全扫描（依赖漏洞、镜像来源固定与可选镜像扫描）。
 *
 * 职责：为 `ops test --profile release` 提供可复现的安全扫描段：
 * 1. `--deps`：执行 `pnpm audit --prod --json`，解析生产依赖漏洞并按 HIGH/CRITICAL 阻断；
 * 2. `--static`：断言外部基础镜像/compose 镜像使用 `@sha256:` digest 固定（仓库内应用镜像
 *    允许由 release tag 指向本地构建产物）；
 * 3. `--image <ref>` / `--images-from <pointer|build-info>`（可选）：本机存在 trivy/grype 时
 *    真实执行镜像漏洞扫描并按 HIGH/CRITICAL 阻断；工具缺失时在报告中显式记录
 *    `imageScan.status=unavailable` 缺口，不伪造通过。
 *
 * 边界：不安装扫描器、不推送/拉取镜像、不读取或打印 secrets、不修改仓库；网络不可用或
 * registry 不可达时以退出码 4 报 precondition，不降级为 pass。
 *
 * 依赖方向：Node 内置模块 + pnpm/docker CLI；被 release 适配器调用，不依赖 profile/入口。
 *
 * 关键不变量：
 * - 漏洞阈值固定为 HIGH/CRITICAL；任何 critical/high 都使 `--deps` 失败；
 * - 报告只含包名、版本、严重性、来源路径与固定结论，不含环境变量、令牌或 registry 凭据；
 * - 工具/网络前置不满足时退出 4 并给出可诊断原因，绝不输出“0 漏洞”冒充扫描通过；
 * - 镜像扫描读取 build-info/指针中的仓库内路径，拒绝越界路径；扫描器原始报告只解析摘要，
 *   不写入环境变量或凭据。
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 仓库根目录（脚本位于 scripts/security/）。 */
export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/u, '');

/** 退出码。 */
export const SCAN_EXIT = Object.freeze({ OK: 0, FINDINGS: 1, USAGE: 2, PRECONDITION: 4 });

/** 阻断的漏洞严重性。 */
export const BLOCKING_SEVERITIES = Object.freeze(['critical', 'high']);

/** 允许使用 release tag（无需 digest）的仓库内应用镜像前缀。 */
const LOCAL_IMAGE_PREFIXES = ['guiwei/'];

/** 镜像扫描器命令模板；扫描器原始报告由各自的 JSON 解析函数消费。 */
const IMAGE_SCANNERS = Object.freeze({
  trivy: (image) => ['image', '--format', 'json', '--quiet', '--scanners', 'vuln', image],
  grype: (image) => ['-o', 'json', '--quiet', image],
});

/** 单镜像扫描超时与输出上限：镜像层元数据较多时 JSON 可能达到数十 MiB。 */
const IMAGE_SCAN_TIMEOUT_MS = 300_000;
const IMAGE_SCAN_MAX_BUFFER = 64 * 1024 * 1024;

/**
 * 解析 `pnpm audit --prod --json` 输出。
 *
 * @param raw 命令 stdout。
 * @returns `{ metadata, advisories, findings }`；JSON 非法时抛错。
 */
export function parseAuditReport(raw) {
  const parsed = JSON.parse(raw);
  const advisories = parsed && typeof parsed === 'object' ? (parsed.advisories ?? {}) : {};
  const findings = [];
  for (const [id, advisory] of Object.entries(advisories)) {
    if (advisory === null || typeof advisory !== 'object') continue;
    const record = /** @type {Record<string, unknown>} */ (advisory);
    findings.push({
      id: String(id),
      module: typeof record['module_name'] === 'string' ? record['module_name'] : 'unknown',
      severity: typeof record['severity'] === 'string' ? record['severity'].toLowerCase() : 'unknown',
      title: typeof record['title'] === 'string' ? record['title'] : '',
      vulnerableVersions: typeof record['vulnerable_versions'] === 'string' ? record['vulnerable_versions'] : '',
      url: typeof record['url'] === 'string' ? record['url'] : '',
    });
  }
  const metadata = parsed && typeof parsed === 'object' && typeof parsed.metadata === 'object' ? parsed.metadata : {};
  return { metadata, advisories, findings };
}

/**
 * 评估依赖审计报告是否阻断。
 *
 * @param report {@link parseAuditReport} 结果。
 * @returns 固定结论与阻断项计数。
 */
export function evaluateAuditReport(report) {
  const blocked = report.findings.filter((finding) => BLOCKING_SEVERITIES.includes(finding.severity));
  const counts = { critical: 0, high: 0, moderate: 0, low: 0, info: 0, unknown: 0 };
  for (const finding of report.findings) {
    if (Object.hasOwn(counts, finding.severity)) counts[finding.severity] += 1;
    else counts.unknown += 1;
  }
  return {
    status: blocked.length > 0 ? 'findings' : 'pass',
    blocking: blocked.length,
    counts,
    findings: report.findings,
  };
}

/**
 * 从 pnpm audit 失败输出中识别网络/registry 前置问题。
 *
 * @param stderr 命令 stderr。
 * @param stdout 命令 stdout（可能不是合法 JSON）。
 * @returns 命中 precondition 时返回原因，否则返回 null。
 */
export function detectAuditPrecondition(stderr, stdout) {
  const text = `${stderr}\n${stdout}`;
  if (/ERR_PNPM_META_FETCH_FAIL|ERR_PNPM_REGISTRIES_MISMATCH|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network/iu.test(text)) {
    return '无法访问 npm registry（依赖审计需要联网）';
  }
  if (/EACCES|EPERM/iu.test(text)) return '当前用户无法读取依赖元数据';
  return null;
}

/**
 * 校验外部镜像是否以 digest 固定。
 *
 * @param files `{ path, text }` 列表（Dockerfile 或 compose 文本）。
 * @returns 违规项（不含任何凭据）。
 */
export function assertPinnedImages(files) {
  const violations = [];
  for (const file of files) {
    const lines = file.text.split(/\r?\n/u);
    // Dockerfile 允许用 ARG 间接固定基础镜像；先收集默认值，再解析 FROM ${ARG}。
    const argDefaults = new Map();
    for (const line of lines) {
      const arg = /^\s*ARG\s+([A-Za-z0-9_]+)=(.+)$/u.exec(line);
      if (arg !== null) argDefaults.set(arg[1], arg[2].trim().replace(/^["']|["']$/gu, ''));
    }
    const resolveImage = (raw) => {
      const indirect = /^\$\{([A-Za-z0-9_]+)(?::-([^}]*))?\}$/u.exec(raw);
      if (indirect === null) return raw;
      return argDefaults.get(indirect[1]) ?? indirect[2] ?? raw;
    };
    // Dockerfile 的 build stage 别名（FROM base AS build）不是外部镜像。
    const stageAliases = new Set();
    for (const line of lines) {
      const stage = /^\s*FROM\s+\S+\s+AS\s+([A-Za-z0-9_.-]+)\s*$/iu.exec(line);
      if (stage !== null) stageAliases.add(stage[1].toLowerCase());
    }
    for (const [index, line] of lines.entries()) {
      const trimmed = line.trim();
      const match = /^(?:-\s*)?image:\s*"?([^"\s]+)"?/u.exec(trimmed);
      if (match === null) continue;
      const image = resolveImage(match[1]);
      if (LOCAL_IMAGE_PREFIXES.some((prefix) => image.startsWith(prefix))) continue;
      if (image.includes('@sha256:')) continue;
      violations.push({ path: file.path, line: index + 1, image });
    }
    // Dockerfile 的 FROM 基础镜像必须 digest 固定；`FROM x AS y` 同样适用。
    for (const [index, line] of lines.entries()) {
      const match = /^\s*FROM\s+([^\s]+)/iu.exec(line);
      if (match === null) continue;
      const image = resolveImage(match[1]);
      if (stageAliases.has(image.toLowerCase())) continue;
      if (image.includes('@sha256:')) continue;
      violations.push({ path: file.path, line: index + 1, image: `FROM ${image}` });
    }
  }
  return violations;
}

/**
 * 读取需要检查的镜像来源文件。
 *
 * @returns `{ path, text }` 列表（相对仓库根路径）。
 */
export function readImageSourceFiles() {
  return [
    'infra/prod/docker-compose.yml',
    'infra/prod/docker-compose.renderer.yml',
    'infra/docker/Dockerfile.api',
    'infra/docker/Dockerfile.worker',
    'apps/renderer/Dockerfile',
  ].map((path) => ({ path, text: readFileSync(join(REPO_ROOT, path), 'utf8') }));
}

/**
 * 探测可用的镜像扫描器。
 *
 * @param probe 命令探测函数（测试可注入）。
 * @returns `{ tool, version }` 或 null。
 */
export function detectImageScanner(probe = (command, args) => spawnSync(command, args, { encoding: 'utf8', timeout: 15_000 })) {
  for (const [tool, args] of [
    ['trivy', ['--version']],
    ['grype', ['--version']],
  ]) {
    const result = probe(tool, args);
    if (result.status === 0) {
      return { tool, version: String(result.stdout ?? '').split('\n')[0] || 'unknown' };
    }
  }
  return null;
}

/**
 * 解析 trivy `image --format json` 报告中的漏洞等级计数。
 *
 * @param raw 扫描器 stdout。
 * @returns {{counts: Object, findings: Array<Object>}} 等级计数与漏洞摘要。
 * @throws {Error} JSON 非法时抛出。
 */
export function parseTrivyReport(raw) {
  const parsed = JSON.parse(raw);
  const counts = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 };
  const findings = [];
  for (const result of Array.isArray(parsed?.Results) ? parsed.Results : []) {
    for (const item of Array.isArray(result?.Vulnerabilities) ? result.Vulnerabilities : []) {
      const severity = String(item?.Severity ?? 'unknown').toLowerCase();
      if (Object.hasOwn(counts, severity)) counts[severity] += 1;
      else counts.unknown += 1;
      findings.push({
        id: String(item?.VulnerabilityID ?? 'unknown'),
        package: String(item?.PkgName ?? 'unknown'),
        severity,
        title: String(item?.Title ?? ''),
      });
    }
  }
  return { counts, findings };
}

/**
 * 解析 grype JSON 报告中的漏洞等级计数。
 *
 * @param raw 扫描器 stdout。
 * @returns {{counts: Object, findings: Array<Object>}} 等级计数与漏洞摘要。
 * @throws {Error} JSON 非法时抛出。
 */
export function parseGrypeReport(raw) {
  const parsed = JSON.parse(raw);
  const counts = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 };
  const findings = [];
  for (const match of Array.isArray(parsed?.matches) ? parsed.matches : []) {
    const severity = String(match?.vulnerability?.severity ?? 'unknown').toLowerCase();
    if (Object.hasOwn(counts, severity)) counts[severity] += 1;
    else counts.unknown += 1;
    findings.push({
      id: String(match?.vulnerability?.id ?? 'unknown'),
      package: String(match?.artifact?.name ?? 'unknown'),
      severity,
      title: String(match?.vulnerability?.description ?? ''),
    });
  }
  return { counts, findings };
}

/**
 * 汇总单镜像扫描结果是否阻断。
 *
 * @param {{counts: Object}} parsed 解析后的漏洞计数。
 * @returns {{status: string, blocking: number, counts: Object}} 固定结论。
 */
export function evaluateImageScan(parsed) {
  const blocking =
    (parsed.counts.critical ?? 0) + (parsed.counts.high ?? 0);
  return { status: blocking > 0 ? 'findings' : 'pass', blocking, counts: parsed.counts };
}

/**
 * 从 build-info 指针或 build-info.json 解析发布镜像引用。
 *
 * @param pointerPath 仓库内相对/绝对路径；指针可含 `buildInfo` 字段。
 * @returns {string[]} 去重后的镜像引用。
 * @throws {Error} 路径越界、文件缺失、JSON 非法或镜像字段缺失时抛出。
 */
export function resolveImagesFrom(pointerPath) {
  const absolute = resolve(REPO_ROOT, pointerPath);
  if (absolute !== REPO_ROOT && !absolute.startsWith(`${REPO_ROOT}/`)) {
    throw new Error(`镜像来源文件越界：${pointerPath}`);
  }
  if (!existsSync(absolute)) throw new Error(`镜像来源文件不存在：${pointerPath}`);
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(absolute, 'utf8'));
  } catch (error) {
    throw new Error(`镜像来源文件无法解析：${pointerPath}（${error?.message ?? error}）`);
  }
  let buildInfo = parsed;
  if (typeof parsed?.buildInfo === 'string') {
    const buildInfoPath = resolve(REPO_ROOT, parsed.buildInfo);
    if (buildInfoPath !== REPO_ROOT && !buildInfoPath.startsWith(`${REPO_ROOT}/`)) {
      throw new Error(`build-info 路径越界：${parsed.buildInfo}`);
    }
    if (!existsSync(buildInfoPath)) throw new Error(`build-info 不存在：${parsed.buildInfo}`);
    try {
      buildInfo = JSON.parse(readFileSync(buildInfoPath, 'utf8'));
    } catch (error) {
      throw new Error(`build-info 无法解析：${parsed.buildInfo}（${error?.message ?? error}）`);
    }
  }
  const images = buildInfo?.images;
  const refs = [
    images?.app?.api?.image,
    images?.app?.worker?.image,
    images?.renderer?.image?.image,
  ];
  if (refs.some((ref) => typeof ref !== 'string' || ref.length === 0)) {
    throw new Error('build-info 缺少 api/worker/renderer 镜像引用');
  }
  return [...new Set(refs)];
}

/**
 * 执行单个镜像扫描并解析结果。
 *
 * @param {string} tool 扫描器（trivy/grype）。
 * @param {string} image 镜像引用。
 * @param {Function} spawn 命令执行函数（测试可注入）。
 * @returns {Object} 单镜像结果；扫描器失败时 status=error，不伪造 pass。
 */
export function runImageScanner(tool, image, spawn = spawnSync) {
  const result = spawn(tool, IMAGE_SCANNERS[tool](image), {
    encoding: 'utf8',
    timeout: IMAGE_SCAN_TIMEOUT_MS,
    maxBuffer: IMAGE_SCAN_MAX_BUFFER,
    env: { ...process.env },
  });
  if (result.error) {
    return { image, status: 'error', reason: `扫描器无法执行：${result.error.message}` };
  }
  if (result.status !== 0) {
    const detail = String(result.stderr ?? '').trim().split('\n').at(-1) ?? '';
    return { image, status: 'error', reason: `${tool} 退出码 ${String(result.status)}${detail ? `：${detail}` : ''}` };
  }
  try {
    const parsed = tool === 'trivy' ? parseTrivyReport(String(result.stdout ?? '')) : parseGrypeReport(String(result.stdout ?? ''));
    return { image, ...evaluateImageScan(parsed), scanner: tool, findings: parsed.findings.slice(0, 50) };
  } catch (error) {
    return { image, status: 'error', reason: `扫描报告无法解析：${error?.message ?? error}` };
  }
}

/**
 * 扫描一组镜像并汇总；扫描器缺失时显式记录缺口。
 *
 * @param {string[]} images 去重后的镜像引用。
 * @param {{probe?: Function, spawn?: Function}} deps 注入点（测试使用）。
 * @returns {Object} 聚合后的 `imageScan` 段。
 */
export function runImageScan(images, { probe, spawn = spawnSync } = {}) {
  const unique = [...new Set(images)];
  if (unique.length === 0) return null;
  const scanner = probe ? detectImageScanner(probe) : detectImageScanner();
  if (scanner === null) {
    return {
      status: 'unavailable',
      reason: '本机未找到 trivy/grype；镜像漏洞扫描需在具备扫描器的构建环境执行',
      images: unique.map((image) => ({ image, status: 'unavailable' })),
      blocking: 0,
    };
  }
  const results = unique.map((image) =>
    runImageScanner(scanner.tool, image, spawn),
  );
  const counts = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 };
  let blocking = 0;
  for (const result of results) {
    blocking += result.blocking ?? 0;
    for (const [key, value] of Object.entries(result.counts ?? {})) {
      if (Object.hasOwn(counts, key)) counts[key] += value;
    }
  }
  const errored = results.filter((result) => result.status === 'error');
  return {
    status: errored.length > 0 ? 'error' : blocking > 0 ? 'findings' : 'pass',
    scanner,
    blocking,
    counts,
    images: results,
  };
}

/**
 * 执行依赖审计命令。
 *
 * @param spawn 命令执行函数（测试可注入）。
 * @returns `{ status, stdout, stderr, error }`。
 */
export function runDependencyAudit(spawn = spawnSync) {
  // 依赖审计只用 registry 的 security-audit 接口；国内 npm 镜像（npmmirror）不代理该接口，
  // 跟随项目 .npmrc 的国内 registry 会让 `ops test --profile release` 以 precondition 失败。
  // 这是漏洞元数据查询，不是构建下载源，因此固定走公共 registry，与镜像源策略解耦。
  const result = spawn('pnpm', ['audit', '--prod', '--json', '--registry', 'https://registry.npmjs.org'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 180_000,
    env: { ...process.env, npm_config_loglevel: 'error' },
  });
  return {
    status: result.status,
    stdout: typeof result.stdout === 'string' ? result.stdout : '',
    stderr: typeof result.stderr === 'string' ? result.stderr : '',
    error: result.error ?? null,
  };
}

/** 解析命令行。 */
function parseArgs(argv) {
  const options = { deps: false, static: false, images: [], imagesFrom: [], report: null, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    switch (arg) {
      case '--deps':
        options.deps = true;
        break;
      case '--static':
        options.static = true;
        break;
      case '--image':
        if (argv[index + 1] === undefined) throw new Error('--image 需要镜像引用');
        options.images.push(argv[index + 1]);
        index += 1;
        break;
      case '--images-from':
        if (argv[index + 1] === undefined) throw new Error('--images-from 需要 build-info 或指针路径');
        options.imagesFrom.push(argv[index + 1]);
        index += 1;
        break;
      case '--report':
        if (argv[index + 1] === undefined) throw new Error('--report 需要路径');
        options.report = argv[index + 1];
        index += 1;
        break;
      case '--json':
        options.json = true;
        break;
      case '--help':
      case '-h':
        options.help = true;
        break;
      default:
        throw new Error(`未知参数：${arg}`);
    }
  }
  if (
    !options.deps &&
    !options.static &&
    options.images.length === 0 &&
    options.imagesFrom.length === 0 &&
    options.help !== true
  ) {
    options.deps = true;
    options.static = true;
  }
  return options;
}

/** 写出报告（目录不存在时创建）。 */
function writeReport(path, report) {
  const target = path.startsWith('/') ? path : join(REPO_ROOT, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', mode: 0o644 });
  return target;
}

/** 主入口。 */
export async function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`security-scan: ${error instanceof Error ? error.message : String(error)}\n`);
    return SCAN_EXIT.USAGE;
  }
  if (options.help === true) {
    process.stdout.write(
      '用法：node scripts/security/scan.mjs [--deps] [--static] [--image REF]... [--images-from PATH]... [--report PATH] [--json]\n',
    );
    return SCAN_EXIT.OK;
  }
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    thresholds: [...BLOCKING_SEVERITIES],
    dependencyAudit: null,
    imagePins: null,
    imageScan: null,
    gaps: [],
  };
  let exitCode = SCAN_EXIT.OK;

  if (options.static) {
    const violations = assertPinnedImages(readImageSourceFiles());
    report.imagePins = { status: violations.length === 0 ? 'pass' : 'fail', violations };
    if (violations.length > 0) exitCode = SCAN_EXIT.FINDINGS;
  }

  if (options.deps) {
    const run = runDependencyAudit();
    const precondition = detectAuditPrecondition(run.stderr, run.stdout);
    let parsed = null;
    try {
      parsed = run.stdout.trim().length > 0 ? parseAuditReport(run.stdout) : null;
    } catch {
      parsed = null;
    }
    if (parsed === null) {
      const reason = precondition ?? (run.error?.message ?? 'pnpm audit 未返回可解析的 JSON');
      report.dependencyAudit = { status: 'precondition-unmet', reason };
      report.gaps.push(`依赖审计未执行：${reason}`);
      exitCode = SCAN_EXIT.PRECONDITION;
    } else {
      const evaluated = evaluateAuditReport(parsed);
      report.dependencyAudit = {
        status: evaluated.status,
        blocking: evaluated.blocking,
        counts: evaluated.counts,
        findings: evaluated.findings.map((finding) => ({
          module: finding.module,
          severity: finding.severity,
          id: finding.id,
          vulnerableVersions: finding.vulnerableVersions,
          title: finding.title,
        })),
        packageCount: parsed.metadata?.dependencies ?? null,
      };
      if (evaluated.status !== 'pass') exitCode = SCAN_EXIT.FINDINGS;
    }
  }

  const images = [...options.images];
  let imagesError = null;
  for (const pointer of options.imagesFrom) {
    try {
      images.push(...resolveImagesFrom(pointer));
    } catch (error) {
      imagesError = error instanceof Error ? error.message : String(error);
      break;
    }
  }
  if (imagesError !== null) {
    report.imageScan = { status: 'precondition-unmet', reason: imagesError, images: [] };
    report.gaps.push(`镜像来源无法解析：${imagesError}`);
    exitCode = SCAN_EXIT.PRECONDITION;
  } else if (images.length > 0) {
    const scan = runImageScan(images);
    report.imageScan = scan;
    if (scan.status === 'unavailable') {
      report.gaps.push('镜像漏洞扫描未执行：本机无 trivy/grype');
    } else if (scan.status === 'error') {
      const reasons = scan.images
        .filter((item) => item.status === 'error')
        .map((item) => `${item.image}: ${item.reason}`);
      report.gaps.push(`镜像漏洞扫描失败：${reasons.join('；')}`);
      exitCode = SCAN_EXIT.PRECONDITION;
    } else if (scan.status === 'findings') {
      exitCode = SCAN_EXIT.FINDINGS;
    }
  }

  if (options.report !== null) {
    const target = writeReport(options.report, report);
    report.reportPath = relative(REPO_ROOT, target).split('\\').join('/');
  }
  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const dependency = report.dependencyAudit === null ? 'skipped' : report.dependencyAudit.status;
    const pins = report.imagePins === null ? 'skipped' : report.imagePins.status;
    const imagesStatus = report.imageScan === null ? 'skipped' : report.imageScan.status;
    process.stdout.write(
      `security-scan: deps=${dependency} imagePins=${pins} imageScan=${imagesStatus} ` +
        `gaps=${report.gaps.length} exit=${exitCode}\n`,
    );
  }
  return exitCode;
}

/** 直接执行时设置退出码。 */
if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then((code) => {
    process.exitCode = code;
  });
}
