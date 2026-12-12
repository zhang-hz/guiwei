#!/usr/bin/env node
/**
 * 预留质量门禁命令的显式失败入口。
 *
 * 目的：门禁命令在实现接入前必须以非零码失败并说明依赖，而不是静默通过；否则本地门禁会出现
 * 「看起来全绿、实际未验证」的假绿状态。命令接入实现后应删除对应的占位分支。
 *
 * 约定：每个命令说明它依赖的能力边界，不记录进度或负责人排期。
 */

/** 命令 → 未接入时的说明（依赖的能力与接入方式）。 */
const COMMAND_GUIDANCE = {
  'test:integration':
    '集成测试需要 PostgreSQL 测试库、独立 schema/事务回滚夹具与可注入时钟；由测试基础设施提供后接入本命令。',
  'test:contract':
    '契约测试需要 OpenAPI 文档、共享 schema 与 Mock DataSource；由共享契约模块提供后接入本命令。',
  'test:e2e:smoke':
    'E2E 冒烟需要可启动的 API 与隔离浏览器旅程；由测试基础设施与前端数据层提供后接入本命令。',
  'openapi:generate':
    'OpenAPI 生成由共享契约模块提供 schema 注册表与确定性生成脚本后接入本命令。',
  'docs:code':
    '代码文档由 TypeDoc 从公开导出的中文 TSDoc 生成；需在公开导出与注释覆盖达到门禁要求后接入本命令。',
};

const commandName = process.argv[2] ?? '';

if (Object.hasOwn(COMMAND_GUIDANCE, commandName)) {
  process.stderr.write(`门禁命令「${commandName}」尚未接入实现，显式失败以避免假绿。\n`);
  process.stderr.write(`依赖：${COMMAND_GUIDANCE[commandName]}\n`);
} else {
  process.stderr.write(
    `未知的预留门禁命令「${commandName}」；可用命令：${Object.keys(COMMAND_GUIDANCE).join('、')}\n`,
  );
}

process.exitCode = 1;
