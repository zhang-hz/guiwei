#!/usr/bin/env node
/**
 * UI 布局门禁包装（CI / 本地统一入口）。
 *
 * 组成：
 * 1. `scripts/layout-contract.mjs`：L1 静态布局契约（棘轮基线只减不增）；
 * 2. `tests/e2e/check/scroll-audit.mjs`：全页滚动 UI 审查（单浏览器串行）。默认只跑已迁移且
 *    已清零缺陷的页面；`--full` 跑全量页面（当前 /rooms 等 W2–W5 迁移页仍有已知缺陷）。
 *
 * 用法：
 *   node scripts/ui-layout-gate.mjs           # 默认门禁（已迁移页面集 + L1）
 *   node scripts/ui-layout-gate.mjs --full    # 全量滚动审查（诊断/迁移完成验收）
 *   UI_LAYOUT_GATE_PAGES=home,family node scripts/ui-layout-gate.mjs  # 局部页面
 *
 * 退出码：layout-contract 非 0，或滚动审查失败 → 1。
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 已迁移并清零滚动缺陷的页面集合（W1–W5 全部页面）；新增页面迁移完成并通过后继续加入。 */
const MIGRATED_PAGES = [
  'home',
  'spaces',
  'rooms',
  'new-cabinet',
  'cabinet',
  'item',
  'add',
  'add-edit',
  'find',
  'find-results',
  'scan',
  'scan-result',
  'notifications',
  'notifications-screen',
  'inbox',
  'inbox-screen',
  'trash',
  'trash-screen',
  'trash-cabinets',
  'import',
  'import-source',
  'admin',
  'family',
  'onboarding',
  'join-invalid',
  'install',
  'install-installed',
];

/** 已知缺陷（不放进默认门禁，归 W4/W5 迁移任务；--full 时可见）。 */
const KNOWN_DEFECTS = [];

function run(command, args, env = {}) {
  const result = spawnSync(command, args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  return result.status ?? 1;
}

const full = process.argv.includes('--full');
console.log('===== UI 布局门禁（L1 契约 + 滚动审查） =====');

const contract = run(process.execPath, ['scripts/layout-contract.mjs']);
if (contract !== 0) {
  console.error('UI 布局门禁失败：L1 layout-contract 存在基线外新增违规。');
  process.exit(1);
}

if (!full) {
  console.log('\n[ui-layout-gate] 已知缺陷（归属 W2–W5 迁移，不进入默认门禁）：');
  for (const entry of KNOWN_DEFECTS) console.log(`  - ${entry.page}: ${entry.defect}（${entry.owner}）`);
}

const pages = process.env.UI_LAYOUT_GATE_PAGES ?? (full ? '' : MIGRATED_PAGES.join(','));
const scrollArgs = ['tests/e2e/run.mjs', '--check', 'scroll-audit'];
const scrollEnv = pages ? { SCROLL_AUDIT_PAGES: pages } : {};
let scroll = run(process.execPath, scrollArgs, scrollEnv);
if (scroll !== 0) {
  // 滚动审查首轮偶发时序抖动（安全区/滚动高度在字体与过渡稳定前测量）；重试一次并显式记录，不忽略持续失败。
  console.warn('\n[ui-layout-gate] 滚动审查首轮失败，重试一次（时序抖动保护）…');
  scroll = run(process.execPath, scrollArgs, scrollEnv);
}
if (scroll !== 0) {
  console.error(`UI 布局门禁失败：滚动审查未通过${full ? '（--full 全量）' : `（页面：${pages}）`}。`);
  process.exit(1);
}
console.log('\nUI 布局门禁通过。');
