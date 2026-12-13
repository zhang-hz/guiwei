#!/usr/bin/env node
/**
 * 固定测试 profile 定义。
 *
 * 职责：声明 `fast`/`ci`/`preview`/`db`/`render`/`e2e`/`docs`/`docs-full`/`release` 九个不可变 profile：
 * 适配器组成、总超时预算、所需资源、是否支持 `--scope`、是否属于局部结果；
 * 并提供按名查询与可运行性判定。
 *
 * 边界：不执行命令、不解析参数、不写报告；不判断单条适配器的内部步骤（由
 * `scripts/ci/registry.mjs` 与适配器负责）；不提供新增 profile 的扩展入口。
 *
 * 依赖方向：只依赖注册表（`registry.mjs`）以校验适配器 id 并判定可运行性；
 * 入口 `ops-test.mjs` 消费本模块；禁止反向依赖入口。
 *
 * 关键不变量：
 * - profile 集合固定为九个，名称与 CI 测试策略一致；新增/删除属于架构变更；
 * - `docs` 只做链接/措辞审计；`docs-full` 只在推送与释放前执行代码参考生成与站点构建；
 * - `fast` 与 `preview` 是局部结果 profile，必须报告 `partial: true`；其余为完整门禁；
 * - 只有全部适配器 `status: 'ready'` 的 profile 可运行；含 planned 适配器时入口以退出码 4 拒绝；
 * - 超时预算按 profile 总时长执行，单适配器超时不得突破 profile 截止时间。
 */

import { getAdapter } from './registry.mjs';

/**
 * @typedef {Object} ProfileDefinition
 * @property {'fast' | 'ci' | 'preview' | 'db' | 'render' | 'e2e' | 'docs' | 'docs-full' | 'release'} name profile 名。
 * @property {string} title 展示名。
 * @property {string} summary 检查范围摘要。
 * @property {string[]} adapters 组成该 profile 的适配器 id（按执行顺序）。
 * @property {number} timeoutMs 整个 profile 的总超时预算（毫秒）。
 * @property {string} budget 人类可读预算，与 CI 测试策略一致。
 * @property {boolean} scopeSupported 是否接受 `--scope`。
 * @property {boolean} partial 是否只产生局部结果。
 * @property {Array<'db' | 'browser' | 'renderer'>} resources 运行所需资源标记。
 * @property {string[]} notes 结果语义与边界说明。
 */

/**
 * 九个固定 profile。
 *
 * @type {ReadonlyArray<ProfileDefinition>}
 */
export const PROFILES = Object.freeze([
  Object.freeze({
    name: 'fast',
    title: '快速反馈',
    summary: '改动范围的类型检查、静态检查、UI 框架硬门禁与相关单测；无相关单测时明确跳过 unit。',
    adapters: Object.freeze(['typecheck', 'lint', 'ui-framework', 'unit']),
    timeoutMs: 120_000,
    budget: '≤2 分钟',
    scopeSupported: true,
    partial: true,
    resources: Object.freeze([]),
    notes: Object.freeze([
      '局部结果（PARTIAL），不作为合并门禁或发布证明。',
      'typecheck/lint 使用根全仓命令；unit 只跑改动命中的包与 tests/unit。',
      '根配置、锁文件或工作区定义变化时 unit 回退全量。',
    ]),
  }),
  Object.freeze({
    name: 'ci',
    title: '集成检查',
    summary: '全仓 typecheck/lint/unit、UI 框架硬门禁、Web 站点构建与密钥扫描。',
    adapters: Object.freeze(['typecheck', 'lint', 'ui-framework', 'unit', 'site', 'secrets']),
    timeoutMs: 600_000,
    budget: '≤10 分钟',
    scopeSupported: false,
    partial: false,
    resources: Object.freeze([]),
    notes: Object.freeze([
      '失败后继续执行剩余适配器并汇总，不跳项。',
      '根 lint 的既有扫描范围不含 apps/web；站点构建覆盖 Web 的类型与打包。',
    ]),
  }),
  Object.freeze({
    name: 'preview',
    title: '预览门禁',
    summary: '预览站点的快速质量门禁：全仓类型检查、静态检查、UI 框架硬门禁与同源 Web 站点构建。',
    adapters: Object.freeze(['typecheck', 'lint', 'ui-framework', 'site']),
    timeoutMs: 240_000,
    budget: '≤4 分钟',
    scopeSupported: false,
    partial: true,
    resources: Object.freeze([]),
    notes: Object.freeze([
      '局部结果（PARTIAL），只证明预览产物可构建；不替代 ci/release 门禁，也不作为合并或发布证明。',
      '不执行 unit/db/render/e2e/docs/secrets；预览部署与测试数据播种不进入本 profile。',
      '站点构建保持同源（不设置 VITE_ASSET_BASE_URL），产物由 `ops preview build` 打包为预览 bundle。',
    ]),
  }),
  Object.freeze({
    name: 'db',
    title: '数据库集成',
    summary: '一次性 PostgreSQL、空库迁移与幂等复跑、后端集成测试。',
    adapters: Object.freeze(['db']),
    timeoutMs: 900_000,
    budget: '≤15 分钟',
    scopeSupported: false,
    partial: false,
    resources: Object.freeze(['db']),
    notes: Object.freeze([
      '使用当次 run 的一次性数据库，不连接开发或公网数据库。',
      '宿主端口固定 127.0.0.1:5432 以通过测试安全护栏；端口占用时 precondition 失败。',
    ]),
  }),
  Object.freeze({
    name: 'render',
    title: '渲染回归',
    summary: 'Clay 27 模型编译、golden 同步校验、WebKit 六视图集成与 Worker/Harness 定向单测。',
    adapters: Object.freeze(['render']),
    timeoutMs: 1_200_000,
    budget: '≤20 分钟',
    scopeSupported: false,
    partial: false,
    resources: Object.freeze(['renderer']),
    notes: Object.freeze([
      '必须记录渲染器类型；不得降画质或减少几何换取通过。',
      '不自动重渲 golden；源内容漂移时由维护者显式执行官方 render-golden 并记录图片变化。',
      'Playwright WebKit headless 为软件渲染，不作为硬件帧率证据。',
    ]),
  }),
  Object.freeze({
    name: 'e2e',
    title: '端到端测试',
    summary: '生产站点预览栈 + 隔离 WebKit 的无凭据冒烟、网络白名单验证与生产构建扫描。',
    adapters: Object.freeze(['e2e']),
    timeoutMs: 1_800_000,
    budget: '≤30 分钟',
    scopeSupported: false,
    partial: false,
    resources: Object.freeze(['browser', 'renderer']),
    notes: Object.freeze([
      '浏览器单实例串行；只运行无凭据旅程；不连接后端/数据库。',
      '外部网络与非白名单目标阻断；finally 清理端口、浏览器、进程并核对残留。',
      'Playwright WebKit headless 为软件渲染，不作为硬件帧率证据。',
    ]),
  }),
  Object.freeze({
    name: 'docs',
    title: '文档审计',
    summary: '知识文档相对链接与时效/进度措辞审计（轻量）。',
    adapters: Object.freeze(['docs']),
    timeoutMs: 180_000,
    budget: '≤3 分钟',
    scopeSupported: false,
    partial: false,
    resources: Object.freeze([]),
    notes: Object.freeze([
      '只做链接与措辞审计；不做 docs:code:check 生成同步，也不构建 VitePress 站点。',
      '代码参考生成与站点构建只在 docs-full profile（推送前）与 release profile（发布前）执行。',
    ]),
  }),
  Object.freeze({
    name: 'docs-full',
    title: '文档生成与构建',
    summary: '代码参考生成同步与 VitePress 站点构建；推送 GitHub 与发布前执行一次。',
    adapters: Object.freeze(['docs-full']),
    timeoutMs: 600_000,
    budget: '≤10 分钟',
    scopeSupported: false,
    partial: false,
    resources: Object.freeze([]),
    notes: Object.freeze([
      '只在推送公开仓与发布前执行；日常 PR 与本地迭代使用 docs profile。',
      'docs:code:check 以 Git 记录为基准，生成物不一致直接失败；禁止手改生成页。',
      '冷缓存构建可能接近 5 分钟，超时预算按最坏情况设置。',
    ]),
  }),
  Object.freeze({
    name: 'release',
    title: '发布门禁',
    summary:
      '串行聚合 ci/db/render/e2e/docs 与安全扫描，随后构建并校验本地 release bundle（镜像/站点/迁移包/SHA256SUMS/build-info），不推送、不上传、不部署。',
    adapters: Object.freeze([
      'typecheck',
      'lint',
      'ui-framework',
      'unit',
      'site',
      'secrets',
      'db',
      'render',
      'e2e',
      'docs',
      'docs-full',
      'release',
    ]),
    timeoutMs: 2_400_000,
    budget: '≤40 分钟',
    scopeSupported: false,
    partial: false,
    resources: Object.freeze(['db', 'browser', 'renderer']),
    notes: Object.freeze([
      'release 适配器先执行依赖审计与镜像 digest 固定扫描；依赖审计需要 npm registry，离线以 precondition 失败。',
      '镜像漏洞扫描依赖本机 trivy/grype；缺失时记录 imageScan=unavailable 缺口，不伪造通过。',
      '前序门禁全部通过后，release 适配器调用 ops ci 构建本地 bundle 并独立复算摘要。',
      '构建只在本机执行；.51/生产宿主、脏工作树（未显式允许）与并发构建都会被拒绝。',
      '产物写入 .artifacts/releases/<release-id>/；脏树构建记录 artifactsDirty=true，不得作为正式发布来源。',
      'docs-full 只在 release 内执行一次：代码参考生成同步与 VitePress 站点构建。',
      '任一步失败或超时都使 release 失败；上传 GitHub Release 与部署仍显式 deferred。',
    ]),
  }),
]);

/**
 * 按名称查询 profile。
 *
 * @param {string} name profile 名。
 * @returns {ProfileDefinition | null} profile 定义；不存在时为 null。
 */
export function getProfile(name) {
  return PROFILES.find((profile) => profile.name === name) ?? null;
}

/**
 * 列出九个 profile 定义。
 *
 * @returns {ReadonlyArray<ProfileDefinition>} 固定顺序的 profile 列表。
 */
export function listProfiles() {
  return PROFILES;
}

/**
 * 判断 profile 是否全部适配器已就绪，可被实际执行。
 *
 * @param {ProfileDefinition} profile profile 定义。
 * @returns {boolean} 全部适配器为 ready 时返回 true。
 */
export function isProfileReady(profile) {
  return profile.adapters.every((id) => getAdapter(id)?.status === 'ready');
}

/**
 * 返回 profile 中尚未就绪的适配器 id。
 *
 * @param {ProfileDefinition} profile profile 定义。
 * @returns {string[]} 未就绪适配器 id；全部就绪时为空数组。
 */
export function listUnreadyAdapters(profile) {
  return profile.adapters.filter((id) => getAdapter(id)?.status !== 'ready');
}

// 导入时校验 profile 与注册表一致，避免运行到一半才发现非法引用。
for (const profile of PROFILES) {
  if (new Set(profile.adapters).size !== profile.adapters.length) {
    throw new Error(`profile "${profile.name}" 含重复适配器`);
  }
  for (const adapterId of profile.adapters) {
    if (!getAdapter(adapterId)) {
      throw new Error(`profile "${profile.name}" 引用了未注册适配器：${adapterId}`);
    }
  }
}
