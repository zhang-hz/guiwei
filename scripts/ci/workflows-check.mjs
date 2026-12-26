#!/usr/bin/env node
/**
 * GitHub Actions workflow 本地静态检查。
 *
 * 职责：解析 `.github/workflows/*.yml`，在本地可执行地检查触发/权限/并发/超时、Action 固定到
 * 完整 commit、run 块的 `bash -n` 语法、禁止项（`secrets`、自托管 Runner、`pull_request_target`、
 * 生产 SSH、镜像 push/login）、workflow 文件集合，以及五份 workflow 的发布契约：
 * `ci.yml` 只跑 `ops test --profile ci|docs`；`db-pr.yml` 只由迁移面 PR 触发并跑 db profile；
 * `release-light.yml` 由普通 tag 触发、跑 ci+docs 门禁后 `ops ci` 构建并草稿校验后发布；
 * `release-heavy.yml` 在 major 或数据库面变化的 tag 上跑全量 release profile；`warm.yml` 只预热 pnpm store。
 *
 * 边界：不连接 GitHub、不执行 workflow、不替换 Runner 行为；只做静态断言，真实 Actions
 * 运行仍需推送后的运行记录。不是公开测试入口，由 `ops test` 的 unit 适配器覆盖。
 *
 * 依赖方向：Node 内置模块 + `yaml`（仓库 devDependency）；不导入业务源码。
 *
 * 关键不变量：
 * - workflow 文件集合固定为五份；任何未固定到 40 位 commit 的 `uses` 都是违规；
 * - 缺少顶层最小权限、job 超时或 `concurrency.group` 都是违规；
 * - 出现 secrets/自托管/生产 SSH 或发布 workflow 申请多余写权限都是违规；
 * - 发布通道判定（light/heavy）与门禁集合不得被弱化：light 不得运行 release/db/render/e2e profile，
 *   heavy 必须运行 release profile；两者都必须草稿校验后发布并按保留策略清理；
 * - 发布元数据与日志不得公开站点资源基址：Release 正文与 step summary 不输出该值，
 *   detect 与发布 job 在引用该基址前遮蔽其值；
 * - 违规集合为空才退出 0；检查器自身的失败（YAML 解析）同样按违规输出。
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse as parseYaml } from 'yaml';

/** 仓库根目录。 */
export const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]$/u, '');

/** 当前允许出现的第三方 Action（仍必须固定到完整 commit）。 */
const ALLOWED_ACTIONS = new Set([
  'actions/checkout',
  'pnpm/action-setup',
  'actions/setup-node',
  'actions/upload-artifact',
  'docker/setup-buildx-action',
  'docker/build-push-action',
]);

/** 固定 workflow 文件集合；新增/删除 workflow 必须同步本清单与发布契约。 */
const EXPECTED_WORKFLOWS = Object.freeze([
  '.github/workflows/ci.yml',
  '.github/workflows/db-pr.yml',
  '.github/workflows/release-heavy.yml',
  '.github/workflows/release-light.yml',
  '.github/workflows/warm.yml',
]);

/** Action 引用必须为 `owner/repo@<40-hex>`。 */
const PINNED_ACTION_PATTERN = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@([0-9a-f]{40})$/u;

/** 权限键与取值白名单。 */
const PERMISSION_KEYS = new Set([
  'actions',
  'attestations',
  'checks',
  'contents',
  'id-token',
  'issues',
  'packages',
  'pull-requests',
  'security-events',
  'statuses',
]);
const PERMISSION_VALUES = new Set(['read', 'write', 'none']);

/** 明确禁止出现在 workflow 中的能力。 */
const FORBIDDEN_PATTERNS = [
  { pattern: /pull_request_target/u, rule: 'forbidden-trigger', message: '不使用 pull_request_target' },
  { pattern: /secrets\./u, rule: 'forbidden-secrets', message: 'workflow 不得引用 secrets' },
  { pattern: /self-hosted/u, rule: 'forbidden-runner', message: '不使用自托管 Runner' },
  { pattern: /\bssh\b|\bscp\b|\brsync\b/u, rule: 'forbidden-ssh', message: 'workflow 不得包含生产 SSH/传输命令' },
];

/** 数据库面目录；用于发布通道判定的 tag 范围 diff。 */
const DATABASE_SURFACE_DIRS = Object.freeze([
  'packages/backend/migrations',
  'scripts/db/reconcile',
  'infra/prod/sql',
]);

/** db-pr 的 PR 触发路径；目录下的任意文件变更都应触发 db profile。 */
const DATABASE_SURFACE_PATHS = Object.freeze(DATABASE_SURFACE_DIRS.map((dir) => `${dir}/**`));

/** 公开输出目标：Release 正文与 Actions step summary。 */
const PUBLIC_METADATA_MARKERS = Object.freeze(['GITHUB_STEP_SUMMARY', 'release-notes.md']);

/** 判断对象是否为普通记录。 */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 读取 workflow 文件；目录缺失时返回空列表由调用方按违规处理。 */
export function readWorkflowFiles(root = REPO_ROOT) {
  const directory = join(root, '.github', 'workflows');
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .sort()
    .map((name) => ({
      file: relative(root, join(directory, name)).split('\\').join('/'),
      text: readFileSync(join(directory, name), 'utf8'),
    }));
}

/** 解析 workflow 文本；YAML 非法时返回 error 而不是抛出。 */
export function parseWorkflow(text) {
  try {
    return { document: parseYaml(text), error: null };
  } catch (error) {
    return { document: null, error: error instanceof Error ? error.message : String(error) };
  }
}

/** 遍历所有步骤。 */
function allSteps(document) {
  const steps = [];
  for (const job of Object.values(document?.jobs ?? {})) {
    if (!isRecord(job) || !Array.isArray(job.steps)) continue;
    for (const step of job.steps) {
      if (isRecord(step)) steps.push(step);
    }
  }
  return steps;
}

/** 遍历所有 `run:` 脚本。 */
function allRunScripts(document) {
  return allSteps(document)
    .map((step) => step.run)
    .filter((run) => typeof run === 'string');
}

/** 返回 job 的步骤列表。 */
function jobSteps(job) {
  return isRecord(job) && Array.isArray(job.steps) ? job.steps.filter(isRecord) : [];
}

/** run 脚本是否引用站点资源基址（含规范化变体的来源变量）。 */
function referencesAssetBase(run) {
  return run.includes('OPS_ASSET_BASE_URL') || run.includes('PRODUCTION_CDN_BASE_URL');
}

/** run 脚本是否用 Actions workflow command 遮蔽站点资源基址。 */
function masksAssetBase(run) {
  return /::add-mask::[^\n]*OPS_ASSET_BASE_URL/u.test(run);
}

/** 行是否把输出重定向到 Release 正文或 step summary。 */
function redirectsToPublicMetadata(line) {
  if (!PUBLIC_METADATA_MARKERS.some((marker) => line.includes(marker))) return false;
  return /(?:>>?|\btee\b)/u.test(line);
}

/**
 * 找出把站点资源基址写入 Release 正文或 step summary 的脚本片段。
 *
 * 只识别重定向/tee 输出与 `{ ... } > file` 分组块；校验命令里读取该变量用于比较不属于公开输出。
 */
function findPublicMetadataLeaks(script) {
  const lines = script.split(/\r?\n/u);
  const leaks = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (redirectsToPublicMetadata(line) && referencesAssetBase(line)) leaks.push(line.trim());
    if (line.trim() !== '{') continue;
    let end = index + 1;
    while (end < lines.length && !lines[end].trim().startsWith('}')) end += 1;
    if (end >= lines.length) continue;
    if (
      redirectsToPublicMetadata(lines[end]) &&
      lines.slice(index, end + 1).some((entry) => referencesAssetBase(entry))
    ) {
      leaks.push(lines[end].trim());
    }
    index = end;
  }
  return leaks;
}

/** 检查 `bash -n` 语法。 */
function shellSyntaxOk(script) {
  const result = spawnSync('bash', ['-n'], {
    input: script,
    encoding: 'utf8',
    timeout: 10_000,
  });
  return result.status === 0;
}

/** 检查权限对象；返回违规描述列表。 */
function validatePermissions(permissions, prefix) {
  const violations = [];
  if (!isRecord(permissions)) {
    violations.push(`${prefix} 缺少 permissions`);
    return violations;
  }
  for (const [key, value] of Object.entries(permissions)) {
    if (!PERMISSION_KEYS.has(key)) violations.push(`${prefix} 含未知权限键：${key}`);
    if (!PERMISSION_VALUES.has(String(value))) violations.push(`${prefix} 权限值非法：${key}=${String(value)}`);
  }
  return violations;
}

/** 权限是否为只读（不出现任何 `write`）。 */
function isReadOnlyPermissions(permissions) {
  return isRecord(permissions) && Object.values(permissions).every((value) => String(value) !== 'write');
}

/** 合并 workflow 顶层与所有 job 的 env，供来源/CDN/通道判定断言使用。 */
function collectEnv(document) {
  const env = {};
  if (isRecord(document.env)) Object.assign(env, document.env);
  for (const job of Object.values(document.jobs ?? {})) {
    if (isRecord(job) && isRecord(job.env)) Object.assign(env, job.env);
  }
  return env;
}

/** 返回包含指定命令文本的 job；不存在时返回 null。 */
function findJobByRun(document, needle) {
  for (const job of Object.values(document.jobs ?? {})) {
    if (!isRecord(job) || !Array.isArray(job.steps)) continue;
    const runs = job.steps
      .filter((step) => isRecord(step) && typeof step.run === 'string')
      .map((step) => step.run)
      .join('\n');
    if (runs.includes(needle)) return job;
  }
  return null;
}

/** 断言触发 tags 含 `v*.*.*`。 */
function requireSemverTagTrigger(document, add, rule) {
  const push = isRecord(document.on) ? document.on.push : null;
  const tags = isRecord(push) && Array.isArray(push.tags) ? push.tags : [];
  if (!tags.includes('v*.*.*')) add(rule, '发布 workflow 只应由 v*.*.* tag 触发');
}

/** 断言发布 workflow 的只写权限收窄到发布 job。 */
function validateReleasePermissions(document, add) {
  if (!isRecord(document.permissions) || String(document.permissions.contents) !== 'read') {
    add('release-permissions', '发布 workflow 顶层 permissions 必须为 contents: read');
  }
  const publishJob = findJobByRun(document, 'gh release create');
  if (publishJob === null) {
    add('release-permissions', '未找到执行 gh release create 的发布 job');
    return;
  }
  if (
    !isRecord(publishJob.permissions) ||
    publishJob.permissions.contents !== 'write' ||
    publishJob.permissions.packages !== 'write'
  ) {
    add('release-permissions', '发布 job 必须且只能申请 contents: write 与 packages: write');
  }
  for (const [jobName, job] of Object.entries(document.jobs ?? {})) {
    if (!isRecord(job)) continue;
    if (job === publishJob) continue;
    if (!isReadOnlyPermissions(job.permissions ?? document.permissions)) {
      add('release-permissions', `非发布 job 不得申请写权限：${jobName}`);
    }
  }
}

/** 断言发布 job 在草稿校验后把同一批镜像推送到公共 GHCR。 */
function validateReleaseRegistry(runText, add) {
  if (!runText.includes('docker login ghcr.io')) add('release-registry', '发布 job 必须登录 GHCR');
  if (!runText.includes('ghcr.io/')) add('release-registry', '发布 job 必须引用 ghcr.io 镜像地址');
  if (!runText.includes('docker push')) add('release-registry', '发布 job 必须推送公共镜像');
}

/** 断言发布 job 由 detect job 的通道判定门控。 */
function validateReleaseChannelGate(document, add) {
  const publishJob = findJobByRun(document, 'gh release create');
  if (publishJob === null) {
    add('release-channel', '未找到执行 gh release create 的发布 job');
    return;
  }
  const needs = Array.isArray(publishJob.needs) ? publishJob.needs : [publishJob.needs];
  if (!needs.includes('detect')) add('release-channel', '发布 job 必须依赖 detect 通道判定');
  if (typeof publishJob.if !== 'string' || !publishJob.if.includes('needs.detect.outputs.mode')) {
    add('release-channel', '发布 job 必须以 needs.detect.outputs.mode 门控');
  }
}

/** 校验通道判定脚本的关键条件（semver、major、数据库面 diff、双通道标记）。 */
function validateChannelDetection(runText, add) {
  const required = [
    { needle: '(0|[1-9][0-9]*)', message: '缺少无前导零的 vMAJOR.MINOR.PATCH 校验' },
    { needle: 'mode=heavy', message: '缺少 heavy 通道判定' },
    { needle: 'mode=light', message: '缺少 light 通道默认值' },
    { needle: 'git diff --name-only', message: '缺少 tag 范围的数据库面变更判定' },
  ];
  for (const item of required) {
    if (!runText.includes(item.needle)) add('release-channel', item.message);
  }
  for (const path of DATABASE_SURFACE_DIRS) {
    if (!runText.includes(path)) add('release-channel', `通道判定缺少数据库面路径：${path}`);
  }
  if (!runText.includes('git rev-parse "$TAG^{commit}"')) add('release-tag', '缺少 tag 指向提交校验');
  if (!runText.includes('git merge-base --is-ancestor')) add('release-tag', '必须校验 tag 属于 master 历史');
  if (!runText.includes('test -z "$(git status --porcelain)"')) add('release-tag', '必须校验工作树干净');
  if (!runText.includes('gh api "repos/$REPO/releases/tags/$TAG"')) add('release-tag', '必须校验 Release 唯一性');
}

/** 校验草稿 → 校验 → 发布 → 保留清理流程。 */
function validateReleasePublishFlow(runText, add, env) {
  if (!runText.includes('gh release create') || !runText.includes('--draft')) {
    add('release-publish', '必须先创建草稿 Release');
  }
  if (!runText.includes('gh release edit') || !runText.includes('--draft=false')) {
    add('release-publish', '校验通过后必须把草稿发布为正式 Release');
  }
  if (!runText.includes('sha256sum -c SHA256SUMS')) add('release-publish', '必须复算 SHA256SUMS');
  if (!runText.includes('gh release upload')) add('release-publish', '必须上传发布资产');
  if (!runText.includes('cmp "$BUNDLE/SHA256SUMS"')) add('release-publish', '发布前必须比对远端校验清单');
  if (!runText.includes('gh release delete') || !runText.includes('RELEASE_RETENTION')) {
    add('release-retention', '必须按保留数量清理旧 Release');
  }
  if (String(env.RELEASE_RETENTION ?? '') !== '5') add('release-retention', 'Release 保留数量必须为 5');
  if (!runText.includes('gh release view "$TAG" --json isDraft')) {
    add('release-publish', '失败时必须识别并删除未完成草稿');
  }
}

/** 校验磁盘清理与构建预算。 */
function validateDiskBudget(runText, add) {
  if (!runText.includes('/usr/local/lib/android') || !runText.includes('/usr/share/dotnet')) {
    add('release-disk', '构建前必须清理 Runner 预装的大型工具目录');
  }
  if (!runText.includes('df --output=avail') || !runText.includes('GiB')) {
    add('release-disk', '构建前必须计算可用磁盘并设置构建预算');
  }
}

/** 校验 CDN 基址与构建来源注入。 */
function validateReleaseEnv(env, add, { requireBuildSource }) {
  if (String(env.OPS_REQUIRE_ASSET_BASE_URL) !== '1') {
    add('release-cdn', '必须设置 OPS_REQUIRE_ASSET_BASE_URL=1');
  }
  const assetBase = String(env.OPS_ASSET_BASE_URL ?? '');
  if (assetBase.trim() === '') add('release-cdn', '必须从仓库变量注入 OPS_ASSET_BASE_URL');
  if (!assetBase.includes('vars.PRODUCTION_CDN_BASE_URL')) {
    add('release-cdn', 'OPS_ASSET_BASE_URL 必须来自 vars.PRODUCTION_CDN_BASE_URL');
  }
  if (String(env.OPS_RELEASE_ID ?? '') !== '${{ github.ref_name }}') {
    add('release-tag', 'OPS_RELEASE_ID 必须取触发 tag');
  }
  if (requireBuildSource && String(env.OPS_BUILD_SOURCE ?? '') !== 'github-release') {
    add('release-source', 'heavy 发布必须设置 OPS_BUILD_SOURCE=github-release');
  }
}

/** 断言 Release 正文与摘要不输出 CDN 基址，且相关 job 在使用前遮蔽该值。 */
function validateReleasePrivacy(document, add) {
  const publishJob = findJobByRun(document, 'gh release create');
  const detectJob =
    isRecord(document.jobs) && isRecord(document.jobs.detect)
      ? document.jobs.detect
      : findJobByRun(document, 'mode=heavy');
  for (const target of [
    { label: 'detect job', job: detectJob },
    { label: '发布 job', job: publishJob },
  ]) {
    if (!isRecord(target.job)) {
      add('release-privacy', `未找到${target.label}，无法校验站点资源基址遮蔽`);
      continue;
    }
    const steps = jobSteps(target.job);
    const firstMask = steps.findIndex(
      (step) => typeof step.run === 'string' && masksAssetBase(step.run),
    );
    if (firstMask < 0) {
      add('release-privacy', `${target.label} 必须用 ::add-mask:: 遮蔽 OPS_ASSET_BASE_URL`);
      continue;
    }
    const firstReference = steps.findIndex(
      (step, index) =>
        index !== firstMask &&
        typeof step.run === 'string' &&
        !masksAssetBase(step.run) &&
        referencesAssetBase(step.run),
    );
    if (firstReference >= 0 && firstMask > firstReference) {
      add('release-privacy', `${target.label} 必须在引用站点资源基址前遮蔽其值`);
    }
  }
  for (const [jobName, job] of Object.entries(document.jobs ?? {})) {
    if (!isRecord(job)) continue;
    for (const step of jobSteps(job)) {
      if (typeof step.run !== 'string') continue;
      if (findPublicMetadataLeaks(step.run).length === 0) continue;
      add(
        'release-privacy',
        `${jobName} 的步骤 ${String(step.name ?? '未命名')} 不得把站点资源基址写入 Release 正文或 step summary`,
      );
    }
  }
}

/** 校验 release-light 契约。 */
function validateLightRelease({ document, runText, env, add }) {
  requireSemverTagTrigger(document, add, 'release-light-trigger');
  validateReleasePermissions(document, add);
  validateReleaseChannelGate(document, add);
  validateChannelDetection(runText, add);
  validateReleaseEnv(env, add, { requireBuildSource: false });
  validateReleasePrivacy(document, add);
  validateReleasePublishFlow(runText, add, env);
  validateReleaseRegistry(runText, add);
  validateDiskBudget(runText, add);

  if (!runText.includes('ops.sh test --profile ci')) add('release-light-contract', 'light 必须执行 ci profile');
  if (!runText.includes('ops.sh test --profile docs')) add('release-light-contract', 'light 必须执行 docs profile');
  for (const profile of ['release', 'db', 'render', 'e2e']) {
    if (runText.includes(`ops.sh test --profile ${profile}`)) {
      add('release-light-contract', `light 不得执行 ${profile} profile`);
    }
  }
  if (!runText.includes('ops.sh ci')) add('release-light-contract', 'light 必须用 ops ci 构建发布产物');
  if (!runText.includes('--source github-release')) add('release-light-contract', 'light 构建必须声明 github-release 来源');
  if (!runText.includes('--release-id')) add('release-light-contract', 'light 构建必须使用触发 tag 作为 release-id');
}

/** 校验 release-heavy 契约。 */
function validateHeavyRelease({ document, runText, env, add }) {
  requireSemverTagTrigger(document, add, 'release-heavy-trigger');
  validateReleasePermissions(document, add);
  validateReleaseChannelGate(document, add);
  validateChannelDetection(runText, add);
  validateReleaseEnv(env, add, { requireBuildSource: true });
  validateReleasePrivacy(document, add);
  validateReleasePublishFlow(runText, add, env);
  validateReleaseRegistry(runText, add);
  validateDiskBudget(runText, add);

  if (!runText.includes('ops.sh test --profile release')) {
    add('release-heavy-contract', 'heavy 必须执行全量 release profile');
  }
  for (const profile of ['ci', 'docs', 'db', 'render', 'e2e']) {
    if (runText.includes(`ops.sh test --profile ${profile}`)) {
      add('release-heavy-contract', `heavy 由 release profile 覆盖 ${profile}，不重复单跑`);
    }
  }
}

/** 校验 READ_ONLY workflow（ci、db-pr、warm）。 */
function validateReadOnlyWorkflow(document, add) {
  if (!isReadOnlyPermissions(document.permissions)) {
    add('permissions', '只读 workflow 顶层 permissions 不得包含 write');
  }
  for (const [jobName, job] of Object.entries(document.jobs ?? {})) {
    if (!isRecord(job)) continue;
    if (job.permissions !== undefined && !isReadOnlyPermissions(job.permissions)) {
      add('permissions', `只读 workflow 的 job 不得申请写权限：${jobName}`);
    }
  }
}

/** 检查单个 workflow 文档；文件名决定契约分支。 */
export function validateWorkflowDocument({ file, document }) {
  const violations = [];
  const add = (rule, message) => violations.push({ file, rule, message });
  if (!isRecord(document)) {
    add('yaml-shape', 'workflow 顶层必须是映射');
    return violations;
  }
  if (typeof document.name !== 'string' || document.name.length === 0) add('name', '缺少 name');
  if (!Object.hasOwn(document, 'on')) add('trigger', '缺少 on 触发定义');
  if (!isRecord(document.permissions)) {
    add('permissions', '缺少顶层 permissions');
  } else {
    for (const message of validatePermissions(document.permissions, '顶层')) add('permissions', message);
  }
  if (!isRecord(document.concurrency) || typeof document.concurrency.group !== 'string' || document.concurrency.group.length === 0) {
    add('concurrency', '缺少 concurrency.group，无法约束同 ref 串行/可取消语义');
  }
  const jobs = document.jobs;
  if (!isRecord(jobs) || Object.keys(jobs).length === 0) {
    add('jobs', '缺少 jobs');
    return violations;
  }
  for (const [jobName, job] of Object.entries(jobs)) {
    if (!isRecord(job)) {
      add('jobs', `job ${jobName} 必须是映射`);
      continue;
    }
    if (!Number.isInteger(job['timeout-minutes']) || job['timeout-minutes'] <= 0) {
      add('timeout', `job ${jobName} 缺少正整数 timeout-minutes`);
    }
    if (job.permissions !== undefined) {
      for (const message of validatePermissions(job.permissions, `job ${jobName}`)) {
        add('permissions', message);
      }
    }
    if (!Array.isArray(job.steps) || job.steps.length === 0) add('steps', `job ${jobName} 缺少 steps`);
  }
  for (const step of allSteps(document)) {
    if (typeof step.uses === 'string') {
      const match = PINNED_ACTION_PATTERN.exec(step.uses.trim());
      if (match === null) {
        add('actions-pinned', `Action 未固定到 40 位 commit：${step.uses}`);
      } else if (!ALLOWED_ACTIONS.has(match[1])) {
        add('actions-allowed', `未登记的 Action：${match[1]}`);
      }
    } else if (typeof step.run !== 'string') {
      add('steps', `步骤既没有 run 也没有 uses：${String(step.name ?? '')}`);
    }
    if (typeof step.run === 'string' && !shellSyntaxOk(step.run)) {
      add('shell-syntax', `run 块 bash -n 失败：${String(step.name ?? '未命名步骤')}`);
    }
  }
  const raw = JSON.stringify(document);
  for (const entry of FORBIDDEN_PATTERNS) {
    if (entry.pattern.test(raw)) add(entry.rule, entry.message);
  }
  const runText = allRunScripts(document).join('\n');
  const env = collectEnv(document);

  if (file.endsWith('ci.yml')) {
    validateReadOnlyWorkflow(document, add);
    if (!runText.includes('ops.sh test --profile ci')) {
      add('ci-contract', 'ci.yml 必须调用 ops test --profile ci');
    }
    if (!runText.includes('ops.sh test --profile docs')) {
      add('ci-contract', 'ci.yml 必须调用 ops test --profile docs');
    }
    for (const profile of ['release', 'db', 'render', 'e2e']) {
      if (runText.includes(`ops.sh test --profile ${profile}`)) {
        add('ci-contract', `ci.yml 不得运行 ${profile} profile`);
      }
    }
    // PR/直推 master 都必须执行同一检查，不按路径跳过。
    const triggers = document.on;
    if (!isRecord(triggers) || !Object.hasOwn(triggers, 'pull_request') || !Object.hasOwn(triggers, 'push')) {
      add('ci-contract', 'ci.yml 必须同时响应 pull_request 与 push');
    }
  }

  if (file.endsWith('db-pr.yml')) {
    validateReadOnlyWorkflow(document, add);
    const triggers = isRecord(document.on) ? document.on : {};
    if (!isRecord(triggers.pull_request)) {
      add('db-pr-contract', 'db-pr.yml 只应由 pull_request 触发');
    }
    for (const trigger of ['push', 'schedule', 'workflow_dispatch']) {
      if (Object.hasOwn(triggers, trigger)) add('db-pr-contract', `db-pr.yml 不应由 ${trigger} 触发`);
    }
    const paths = isRecord(triggers.pull_request) && Array.isArray(triggers.pull_request.paths)
      ? triggers.pull_request.paths
      : [];
    for (const required of DATABASE_SURFACE_PATHS) {
      if (!paths.includes(required)) add('db-pr-contract', `db-pr 触发路径缺少：${required}`);
    }
    if (!runText.includes('ops.sh test --profile db')) {
      add('db-pr-contract', 'db-pr.yml 必须调用 ops test --profile db');
    }
    for (const profile of ['release', 'ci', 'render', 'e2e']) {
      if (runText.includes(`ops.sh test --profile ${profile}`)) {
        add('db-pr-contract', `db-pr 不得运行 ${profile} profile`);
      }
    }
  }

  if (file.endsWith('release-light.yml')) {
    validateLightRelease({ document, runText, env, add });
  }

  if (file.endsWith('release-heavy.yml')) {
    validateHeavyRelease({ document, runText, env, add });
  }

  if (file.endsWith('warm.yml')) {
    validateReadOnlyWorkflow(document, add);
    const rawText = JSON.stringify(document);
    if (rawText.includes('docker/setup-buildx-action') || rawText.includes('docker/build-push-action')) {
      add('warm-cache-scope', 'warm 不得预热 Docker buildx 层缓存（ops ci 不消费）');
    }
    if (rawText.includes('type=gha')) {
      add('warm-cache-scope', 'warm 不得使用 type=gha 层缓存');
    }
    if (runText.includes('ops.sh test')) add('warm-cache-scope', 'warm 不是测试或发布门禁');
    const usesNode = allSteps(document).some(
      (step) => typeof step.uses === 'string' && step.uses.startsWith('actions/setup-node@'),
    );
    if (!usesNode) add('warm-cache-scope', 'warm 必须使用 setup-node 的 pnpm 缓存');
    const cache = allSteps(document)
      .filter((step) => typeof step.uses === 'string' && step.uses.startsWith('actions/setup-node@'))
      .map((step) => step.with?.cache)
      .filter(Boolean);
    if (!cache.includes('pnpm')) add('warm-cache-scope', 'setup-node 必须启用 cache: pnpm');
  }

  return violations;
}

/**
 * 加载并检查仓库内全部 workflow。
 *
 * @param {string} root 仓库根目录。
 * @returns {{files: string[], violations: Array<Object>, checks: string[]}} 检查结果。
 */
export function collectViolations(root = REPO_ROOT) {
  const files = readWorkflowFiles(root);
  const violations = [];
  const checks = [
    'yaml-parse',
    'workflow-set',
    'trigger',
    'permissions',
    'concurrency',
    'timeout',
    'actions-pinned',
    'shell-syntax',
    'forbidden-capabilities',
    'ci-contract',
    'db-pr-contract',
    'release-light-contract',
    'release-heavy-contract',
    'release-channel',
    'release-tag',
    'release-cdn',
    'release-source',
    'release-privacy',
    'release-publish',
    'release-retention',
    'release-permissions',
    'release-registry',
    'release-disk',
    'warm-cache-scope',
  ];
  if (files.length === 0) {
    violations.push({ file: '.github/workflows', rule: 'missing', message: '未找到 workflow 文件' });
    return { files: [], violations, checks };
  }
  const fileNames = files.map((entry) => entry.file);
  for (const expected of EXPECTED_WORKFLOWS) {
    if (!fileNames.includes(expected)) {
      violations.push({ file: expected, rule: 'workflow-set', message: '缺少固定 workflow 文件' });
    }
  }
  for (const actual of fileNames) {
    if (!EXPECTED_WORKFLOWS.includes(actual)) {
      violations.push({ file: actual, rule: 'workflow-set', message: '出现未登记的 workflow 文件' });
    }
  }
  for (const entry of files) {
    const parsed = parseWorkflow(entry.text);
    if (parsed.error !== null) {
      violations.push({ file: entry.file, rule: 'yaml-parse', message: parsed.error });
      continue;
    }
    violations.push(...validateWorkflowDocument({ file: entry.file, document: parsed.document }));
  }
  return { files: fileNames, violations, checks };
}

/** 直接执行：输出结果并以违规数决定退出码。 */
function main() {
  const json = process.argv.includes('--json');
  const result = collectViolations(REPO_ROOT);
  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(`workflows: files=${result.files.length} violations=${result.violations.length}\n`);
    for (const violation of result.violations) {
      process.stdout.write(`- ${violation.file} [${violation.rule}] ${violation.message}\n`);
    }
    process.stdout.write(`checks: ${result.checks.join(', ')}\n`);
  }
  return result.violations.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main();
}
