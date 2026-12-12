#!/usr/bin/env node
/**
 * 公开导出暂存树的私有进度链接降级。
 *
 * 职责：遍历暂存树中的 Markdown，把指向已排除私有进度目录（路径段含 `progress`）的相对链接与图片
 * 替换为纯文本说明，避免公开仓出现断链；外部 URL、锚点与普通相对链接保持不变。
 *
 * 边界：只改 Markdown 文本，不创建/删除文件，不访问网络，不校验目标是否存在；不处理 HTML 链接。
 * 依赖方向：仅 Node 内置模块；由 `public-export.sh` 在脱敏后、泄漏门禁前调用。
 *
 * 关键不变量：
 * - 只降级路径段包含 `progress` 的相对目标；`http(s)`、`mailto:`、纯锚点不参与；
 * - 图片降级为“（说明：私有进度记录）”，链接降级为“说明（私有进度记录）”；
 * - 返回标准输出为替换条数，便于导出清单记录；失败以非零退出码终止导出。
 */

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SKIP_DIRS = new Set(['.git', 'node_modules', '.artifacts']);
const LINK_PATTERN = /(!?)\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

/**
 * 递归列出 Markdown 文件。
 *
 * @param {string} root 暂存树根目录。
 * @returns {string[]} 绝对路径列表。
 */
function listMarkdown(root) {
  const out = [];
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(join(dir, entry.name));
        continue;
      }
      if (entry.isFile() && entry.name.endsWith('.md')) out.push(join(dir, entry.name));
    }
  }
  return out;
}

/**
 * 判断相对链接是否指向已排除的私有进度目录。
 *
 * @param {string} target Markdown 链接目标（可能带锚点）。
 * @returns {boolean} 需要降级时为 true。
 */
function pointsToPrivateProgress(target) {
  const normalized = target.split('#', 1)[0];
  if (normalized.startsWith('http://') || normalized.startsWith('https://')) return false;
  if (normalized.startsWith('mailto:') || normalized.startsWith('#')) return false;
  return normalized
    .split('/')
    .filter((part) => part !== '' && part !== '.' && part !== '..')
    .includes('progress');
}

const stage = process.argv[2];
if (!stage) {
  process.stderr.write('用法：node public-normalize-links.mjs <stage-dir>\n');
  process.exit(2);
}

let rewrites = 0;
for (const file of listMarkdown(stage)) {
  const original = readFileSync(file, 'utf8');
  const updated = original.replace(LINK_PATTERN, (full, bang, label, target) => {
    if (!pointsToPrivateProgress(target)) return full;
    rewrites += 1;
    return bang ? `（${label}：私有进度记录）` : `${label}（私有进度记录）`;
  });
  if (updated !== original) writeFileSync(file, updated, 'utf8');
}

process.stdout.write(String(rewrites));
