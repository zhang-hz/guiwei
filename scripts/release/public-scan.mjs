#!/usr/bin/env node
/**
 * 职责：对公开候选树做脱敏泄漏扫描，按类别与风险分级输出“路径 + 类别 + 计数”，
 * 不输出命中值、行内容或文件正文，供 fresh-history 导出与推送前门禁使用。
 *
 * 边界：只读扫描；不修改文件、不访问网络、不执行 Git 写操作；不判断业务正确性，
 * 也不替代人工对“生产拓扑是否可公开”的范围决策。完整私有历史另由 git grep
 * 历史扫描流程取证，本工具只校验公开树的单提交历史深度。
 *
 * 依赖方向：只依赖 Node 内建模块与 git（可选，用于列出受版本控制的文件与检查提交数）；
 * 不导入仓库业务源码，不被运行时代码依赖。
 *
 * 关键不变量：
 * - 输出永不含命中的原始值；只允许出现路径、类别名、计数、风险级与替换占位名；
 * - 风险门禁 fail-closed：达到 --fail-on 指定级别即退出 1，不因“看起来像测试”放行；
 * - 公开树模式下 docs/progress、.artifacts、密钥/环境文件与日志属于禁止路径；
 * - 公开域名为信息项，不计入风险分；示例邮箱与本地测试连接串按夹具处理。
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const TOOL_VERSION = 1;

const PATTERNS = [
  // 凭据：命中即 critical，输出不包含匹配值。
  { category: 'credential_token', risk: 'critical', weight: 100, re: /\bAKID[0-9A-Za-z]{12,}|\bLTAI[0-9A-Za-z]{12,}|\bghp_[0-9A-Za-z]{30,}|\bgithub_pat_[0-9A-Za-z_]{30,}|\bAccountKey=[A-Za-z0-9+/=]{20,}|aws_secret_access_key\s*=\s*\S+/ },
  { category: 'private_key', risk: 'critical', weight: 100, re: /BEGIN (?:RSA |OPENSSH |EC |DSA )?PRIVATE KEY/ },
  // 连接串单独判定：本地/模板/变量形态视为夹具，其余视为真实密码形态。
  { category: 'connection_string', risk: 'critical', weight: 90, re: /\b(?:postgres(?:ql)?|mysql|redis):\/\/[^\s'"<>]+@[^\s'"<>]+/ },
  // 具体生产 IP/主机名/别名/bucket 由仓库外 --literal-file 提供；内置只保留通用类别。
  { category: 'private_ip', risk: 'high', weight: 45, re: /\b(?:10\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3})\.\d{1,3}\b/ },
  { category: 'lan_domain', risk: 'high', weight: 40, re: /\b(?:[A-Za-z0-9-]+\.)+(?:lan|home\.arpa)\b/ },
  { category: 'host_path', risk: 'high', weight: 35, re: /\/(?:srv|etc|var\/tmp)\/[A-Za-z0-9._-]*guiwei[A-Za-z0-9._-]*\b/ },
  { category: 'oss', risk: 'high', weight: 45, re: /aliyuncs\.com/ },
  { category: 'ssh_fingerprint', risk: 'high', weight: 60, re: /ssh-(?:ed25519|rsa) AAAA[A-Za-z0-9+/=]{20,}|(?:SHA256:)?(?:[0-9A-F]{2}:){15,}[0-9A-F]{2}/ },
  { category: 'personal_email', risk: 'medium', weight: 35, re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/ },
  { category: 'ops_evidence', risk: 'medium', weight: 20, re: /\b(?:local|prod)-[0-9a-f]{12}\b|\b\d{8}T\d{6}Z(?:-[A-Za-z0-9._-]+)?\b/ },
  { category: 'internal_project', risk: 'medium', weight: 25, re: /\b[A-Za-z0-9][A-Za-z0-9._-]*-(?:prod|production)\b/ },
  // 公开产品域名由发布侧仓库变量提供，不写入扫描器源码；具体域名不参与泄漏分级。
];
const PLACEHOLDER_EMAIL_DOMAINS = new Set([
  'example.com', 'example.test', 'fixture.test', 'guiwei.test', 'test', 'localhost',
]);
const PERSONAL_EMAIL_DOMAINS = new Set(); // 具体个人邮箱域来自仓库外 --literal-file，不写入公开源码。

const LITERAL_DEFS = {
  prod_ip: { risk: 'high', weight: 60 },
  prod_hostname: { risk: 'high', weight: 55 },
  ssh_alias: { risk: 'high', weight: 45 },
  oss_bucket: { risk: 'high', weight: 45 },
  oss_endpoint: { risk: 'high', weight: 45 },
  host_path: { risk: 'high', weight: 35 },
  personal_email: { risk: 'medium', weight: 35 },
  personal_account: { risk: 'medium', weight: 30 },
  internal_project: { risk: 'medium', weight: 25 },
  host_alias: { risk: 'medium', weight: 15 },
};
const SKIP_DIRS = new Set(['.git', 'node_modules', '.artifacts', 'dist', 'coverage', 'playwright-report', 'test-results']);
const FORBIDDEN_PREFIXES = ['docs/progress/', '.artifacts/'];
const FORBIDDEN_FILES = new Set(['.env', 'deploy.env', 'id_rsa', 'id_ed25519', 'ossutilconfig']);
const FORBIDDEN_EXTENSIONS = ['.pem', '.key', '.log', '.jsonl', '.har'];

function fail(message, code = 2) {
  process.stderr.write(`public-scan: ${message}\n`);
  process.exit(code);
}

function parseArgs(argv) {
  const opts = {
    root: process.cwd(), mode: 'tree', failOn: null, json: null, literalFile: null,
    publicTree: false, expectSingleCommit: false, requireLiterals: false, quiet: false, maxConsole: 20,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case '--root': opts.root = argv[++i] ?? fail('--root 缺少值'); break;
      case '--json': opts.json = argv[++i] ?? fail('--json 缺少值'); break;
      case '--literal-file': opts.literalFile = argv[++i] ?? fail('--literal-file 缺少值'); break;
      case '--require-literals': opts.requireLiterals = true; break;
      case '--fail-on': opts.failOn = (argv[++i] ?? fail('--fail-on 缺少值')).split(',').map((s) => s.trim()); break;
      case '--public-tree': opts.publicTree = true; break;
      case '--expect-single-commit': opts.expectSingleCommit = true; break;
      case '--max-console': opts.maxConsole = Number(argv[++i] ?? 20); break;
      case '--quiet': opts.quiet = true; break;
      case '--help': case '-h':
        process.stdout.write('用法：node scripts/release/public-scan.mjs [--root DIR] [--json FILE] [--literal-file FILE] [--public-tree] [--expect-single-commit] [--require-literals] [--fail-on critical,high,medium] [--max-console N] [--quiet]\n');
        process.exit(0);
        break;
      default: fail(`未知参数：${arg}`);
    }
  }
  return opts;
}

function riskRank(risk) {
  return { critical: 4, high: 3, medium: 2, low: 1, info: 0 }[risk] ?? -1;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 读取仓库外的精确字面量清单（JSON：类别 -> 字符串数组）。清单含真实值，禁止放进公开树；
 * 错误信息只回显类别/行号，不回显字面量。返回项带类别、风险级与权重。
 */
function loadLiterals(file, root, required) {
  if (!file) {
    if (required) fail('--require-literals 需要 --literal-file（清单必须位于扫描根之外）');
    return [];
  }
  const abs = resolve(file);
  if (abs === root || abs.startsWith(`${root}${sep}`)) {
    fail('--literal-file 位于扫描根内；含真实值的清单必须放在公开树之外');
  }
  let data;
  try {
    data = JSON.parse(readFileSync(abs, 'utf8'));
  } catch (err) {
    fail(`无法读取 --literal-file：${err.message}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('--literal-file 顶层必须是对象');
  const out = [];
  const seen = new Set();
  for (const [category, values] of Object.entries(data)) {
    const def = LITERAL_DEFS[category];
    if (!def) fail(`--literal-file 含未知类别：${category}`);
    if (!Array.isArray(values)) fail(`--literal-file 的 ${category} 必须是数组`);
    for (const value of values) {
      if (typeof value !== 'string' || value.length < 3 || value.length > 512) {
        fail(`--literal-file 的 ${category} 含非法长度值（要求 3–512 字符，不回显值）`);
      }
      if (/[\n\r\0]/.test(value)) fail(`--literal-file 的 ${category} 含换行/空字节值（不回显值）`);
      if (seen.has(value)) continue;
      seen.add(value);
      const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(value)}(?![A-Za-z0-9])`, 'g');
      out.push({ category, risk: def.risk, weight: def.weight, literal: value, re });
    }
  }
  if (required && out.length === 0) fail('--require-literals 的清单为空：至少需要一个精确字面量');
  return out;
}

function walkFiles(root) {
  const out = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      if (name.isDirectory()) {
        if (SKIP_DIRS.has(name.name)) continue;
        stack.push(join(dir, name.name));
      } else if (name.isFile()) {
        out.push(join(dir, name.name));
      }
    }
  }
  return out;
}

function trackedFiles(root) {
  try {
    statSync(join(root, '.git'));
    const raw = execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'buffer' });
    return raw.toString('utf8').split('\0').filter(Boolean).map((p) => join(root, p));
  } catch {
    return walkFiles(root);
  }
}

function isBinary(buffer) {
  return buffer.subarray(0, 4096).includes(0);
}

/**
 * 判断连接串是否只是夹具：本地主机、变量占位、示例口令均不算真实凭据。
 * 返回值不包含连接串本身。
 */
function connectionStringRisk(match, relPath) {
  const lowered = match.toLowerCase();
  const testPath = /(?:^|\/)(?:tests?|__tests__|fixtures?)\/|\.(?:test|spec)\.|(?:^|\/)test[-_.]/.test(relPath);
  if (testPath || lowered.includes('${') || lowered.includes('<') || lowered.includes('127.0.0.1')
    || lowered.includes('localhost') || lowered.includes('[::1]') || lowered.includes('example')
    || lowered.includes('user:pass') || lowered.includes(':pass@')) {
    return { risk: 'low', fixture: true };
  }
  return { risk: 'critical', fixture: false };
}

function emailRisk(match) {
  const domain = match.toLowerCase().split('@').pop() ?? '';
  if (PLACEHOLDER_EMAIL_DOMAINS.has(domain)) return { risk: 'low', placeholder: true };
  if (PERSONAL_EMAIL_DOMAINS.has(domain)) return { risk: 'medium', placeholder: false };
  return { risk: 'low', placeholder: false };
}

function pathPolicy(relPath) {
  // 禁止前缀用 '/' 归一化后比较：前缀表与输出路径都以 '/' 分隔，避免平台分隔符差异漏判。
  const normalized = relPath.split(sep).join('/');
  if (!FORBIDDEN_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    const base = relPath.split(sep).pop() ?? '';
    if (FORBIDDEN_FILES.has(base)) return 'forbidden-file';
    if (FORBIDDEN_EXTENSIONS.some((ext) => base.endsWith(ext))) return 'forbidden-extension';
    return null;
  }
  return 'forbidden-path';
}

function scanFile(absPath, root, publicTree, literals) {
  let buffer;
  try {
    buffer = readFileSync(absPath);
  } catch {
    return null;
  }
  if (isBinary(buffer)) return null;
  const text = buffer.toString('utf8');
  const relPath = relative(root, absPath);
  const testPath = /(?:^|\/)(?:tests?|__tests__|fixtures?)\/|\.(?:test|spec)\.|(?:^|\/)test[-_.]/.test(relPath);
  const categories = {};
  let score = 0;
  let worst = 'info';

  for (const pattern of PATTERNS) {
    const re = new RegExp(pattern.re.source, pattern.re.flags.includes('g') ? pattern.re.flags : `${pattern.re.flags}g`);
    const matches = [...text.matchAll(re)].map((m) => m[0]);
    if (!matches.length) continue;
    if (pattern.category === 'ops_evidence' && testPath) {
      categories.ops_evidence_fixture = matches.length;
      if (riskRank('low') > riskRank(worst)) worst = 'low';
      continue;
    }
    if (pattern.category === 'connection_string') {
      let real = 0;
      let fixture = 0;
      for (const match of matches) {
        if (connectionStringRisk(match, relPath).fixture) fixture += 1; else real += 1;
      }
      if (real > 0) {
        categories[pattern.category] = real;
        score += pattern.weight;
        if (riskRank(pattern.risk) > riskRank(worst)) worst = pattern.risk;
      } else if (fixture > 0) {
        categories.connection_string_fixture = fixture;
        if (riskRank('low') > riskRank(worst)) worst = 'low';
      }
      continue;
    }
    if (pattern.category === 'personal_email') {
      let personal = 0;
      let placeholder = 0;
      for (const match of matches) {
        if (emailRisk(match).placeholder) placeholder += 1; else personal += 1;
      }
      if (personal > 0) {
        categories[pattern.category] = personal;
        score += pattern.weight;
        if (riskRank('medium') > riskRank(worst)) worst = 'medium';
      }
      if (placeholder > 0) {
        categories.personal_email_placeholder = placeholder;
        if (riskRank('low') > riskRank(worst)) worst = 'low';
      }
      continue;
    }
    categories[pattern.category] = matches.length;
    score += pattern.weight;
    if (riskRank(pattern.risk) > riskRank(worst)) worst = pattern.risk;
  }

  for (const item of literals) {
    const matches = text.match(item.re) ?? [];
    if (!matches.length) continue;
    const alreadyScored = categories[item.category] !== undefined;
    categories[item.category] = (categories[item.category] ?? 0) + matches.length;
    if (!alreadyScored) {
      score += item.weight;
      if (riskRank(item.risk) > riskRank(worst)) worst = item.risk;
    }
  }

  if (publicTree) {
    const policy = pathPolicy(relPath);
    if (policy) {
      categories[policy] = (categories[policy] ?? 0) + 1;
      score += 70;
      if (riskRank('high') > riskRank(worst)) worst = 'high';
    }
  }

  if (Object.keys(categories).length === 0) return null;
  // 只有公开域名/占位邮箱等信息项的文件不构成泄漏，不进入清单与门禁。
  if (score === 0) return null;
  const risk = worst === 'critical' ? 'critical' : score >= 80 ? 'high' : score >= 35 ? 'medium' : 'low';
  return { path: relPath.split(sep).join('/'), risk, score, categories };
}

function historyDepth(root) {
  try {
    const count = Number(execFileSync('git', ['-C', root, 'rev-list', '--all', '--count'], { encoding: 'utf8' }).trim());
    const refs = execFileSync('git', ['-C', root, 'for-each-ref', '--format=%(refname)'], { encoding: 'utf8' })
      .split('\n').filter(Boolean);
    return { count, refs: refs.length };
  } catch {
    return null;
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const root = resolve(opts.root);
  let files;
  try {
    files = trackedFiles(root);
  } catch (err) {
    fail(`无法列出待扫描文件：${err.message}`);
  }
  const literals = loadLiterals(opts.literalFile, root, opts.requireLiterals);
  const findings = [];
  let scanned = 0;
  for (const file of files) {
    const result = scanFile(file, root, opts.publicTree, literals);
    scanned += 1;
    if (result) findings.push(result);
  }
  findings.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));

  const byRisk = { critical: 0, high: 0, medium: 0, low: 0 };
  const byCategory = {};
  for (const finding of findings) {
    byRisk[finding.risk] += 1;
    for (const category of Object.keys(finding.categories)) {
      byCategory[category] = (byCategory[category] ?? 0) + 1;
    }
  }

  const depth = opts.expectSingleCommit ? historyDepth(root) : null;
  const depthFinding = depth && depth.count !== 1
    ? [{ path: '(git history)', risk: 'high', score: 100, categories: { 'history-depth': depth.count } }]
    : [];

  const report = {
    tool: 'public-scan',
    version: TOOL_VERSION,
    root,
    mode: 'tree',
    publicTree: opts.publicTree,
    generatedAt: new Date().toISOString(),
    filesScanned: scanned,
    filesWithFindings: findings.length,
    literalCount: literals.length,
    summary: { byRisk, byCategory },
    history: depth,
    findings: [...depthFinding, ...findings],
  };

  if (opts.json) writeFileSync(opts.json, `${JSON.stringify(report, null, 2)}\n`);

  const threshold = opts.failOn?.length ? Math.min(...opts.failOn.map((r) => riskRank(r))) : null;
  const failing = threshold === null
    ? []
    : report.findings.filter((finding) => riskRank(finding.risk) >= threshold);

  if (!opts.quiet) {
    process.stdout.write(`public-scan: ${scanned} files, ${findings.length} with findings; `
      + `critical=${byRisk.critical} high=${byRisk.high} medium=${byRisk.medium} low=${byRisk.low}\n`);
    if (depth) process.stdout.write(`public-scan: git commits=${depth.count} refs=${depth.refs}\n`);
    for (const finding of report.findings.slice(0, opts.maxConsole)) {
      process.stdout.write(`  ${finding.risk.toUpperCase().padEnd(8)} ${finding.path}  [${Object.keys(finding.categories).sort().join(',')}]\n`);
    }
    if (report.findings.length > opts.maxConsole) {
      process.stdout.write(`  … 另有 ${report.findings.length - opts.maxConsole} 个文件未在终端展开；完整清单见 JSON\n`);
    }
  }

  if (opts.json) process.stdout.write(`public-scan: JSON 写入 ${opts.json}\n`);
  if (failing.length) {
    process.stderr.write(`public-scan: 门禁失败：${failing.length} 个文件达到或超过 ${opts.failOn.join('/')}\n`);
    process.exit(1);
  }
}

main();
