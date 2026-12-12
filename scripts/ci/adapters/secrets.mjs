#!/usr/bin/env node
/**
 * `secrets` 适配器：包装仓库密钥扫描脚本。
 *
 * 职责：执行 `pnpm -w secrets:scan`（`scripts/check-secrets.mjs`），扫描 git 可见文件中的
 * 已知凭据模式；命中即失败。
 *
 * 边界：不读取或打印凭据值、不访问网络、不自动修复、不新增忽略规则；不负责依赖漏洞
 * 扫描、镜像扫描或历史提交扫描。
 *
 * 依赖方向：只声明命令与元数据；扫描器由 `scripts/check-secrets.mjs` 提供。
 *
 * 关键不变量：只报告失败计数，不回显命中内容；任何命中都转化为适配器失败，不降级为 warning。
 */

/**
 * secrets 适配器定义。
 *
 * 用途：为 `ci` profile 提供 git 可见文件的凭据模式扫描，命中即阻断。
 *
 * @remarks
 * - `buildPlan()` 不接收上下文，返回单个 `pnpm -w secrets:scan` 步骤；
 * - 扫描器启动失败或非 0 退出时适配器失败，失败摘录只保留日志尾部，不回显命中内容；
 * - `analyze(logText)` 解析扫描文件数与命中数，解析失败时返回空对象。
 *
 * @type {import('../registry.mjs').AdapterDefinition}
 */
export default {
  id: 'secrets',
  title: '密钥扫描',
  summary: '扫描 git 可见文件中的已知凭据模式，命中即失败。',
  status: 'ready',
  timeoutMs: 120_000,
  scopeSupport: false,
  resources: [],
  logFileName: 'secrets.log',
  commands: ['pnpm -w secrets:scan'],
  prerequisites: [],
  notes: ['扫描范围是 git 可见文件；不读取被 .gitignore 排除的本地密钥、产物与缓存。'],
  /**
   * 生成密钥扫描步骤。
   *
   * @returns {import('../registry.mjs').AdapterPlan} 单个密钥扫描步骤。
   */
  buildPlan() {
    return {
      steps: [
        {
          label: '仓库密钥扫描',
          command: 'pnpm',
          args: ['-w', 'secrets:scan'],
        },
      ],
    };
  },
  /**
   * 从扫描输出提取文件数与命中数，便于报告核对覆盖范围。
   *
   * @param {string} logText 适配器日志文本。
   * @returns {Record<string, number>} 指标；解析失败时为空对象。
   */
  analyze(logText) {
    const scanned = [...logText.matchAll(/检查\s+(\d+)\s+个文件/g)].at(-1)?.[1];
    const findings = [...logText.matchAll(/发现\s+(\d+)\s+处疑似凭据/g)].at(-1)?.[1];
    const metrics = {};
    if (scanned !== undefined) metrics.scannedFiles = Number(scanned);
    if (findings !== undefined) metrics.findings = Number(findings);
    return metrics;
  },
};
