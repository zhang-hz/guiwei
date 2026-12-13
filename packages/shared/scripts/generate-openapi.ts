/**
 * OpenAPI 生成脚本：把 `packages/shared` 的 schema 注册表写成 `packages/shared/openapi.json`。
 *
 * 运行方式：`pnpm -w openapi:generate`（根 scripts 别名 → `tsx packages/shared/scripts/generate-openapi.ts`）。
 * `--check` 模式只比较磁盘生成物与当前注册表，不写文件；不一致时以退出码 1 结束（供漂移门禁使用）。
 *
 * 约束：生成物是提交到仓库的契约产物，只能由本脚本生成，不得手改；
 * 输出确定性由 `serializeGuiweiOpenApiDocument` 保证（schema 排序、路径排序、固定缩进）。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { serializeGuiweiOpenApiDocument } from '../src/openapi/document.js';

const targetPath = fileURLToPath(new URL('../openapi.json', import.meta.url));
const content = serializeGuiweiOpenApiDocument();
const checking = process.argv.includes('--check');

if (checking) {
  const current = existsSync(targetPath) ? readFileSync(targetPath, 'utf8') : '';
  if (current !== content) {
    process.stderr.write(
      'openapi.json 与 schema 注册表不一致；请运行 pnpm -w openapi:generate 并提交生成物。\n',
    );
    process.exitCode = 1;
  } else {
    process.stdout.write('openapi.json 与 schema 注册表一致。\n');
  }
} else {
  writeFileSync(targetPath, content, 'utf8');
  process.stdout.write(`openapi.json 已写入：${targetPath}\n`);
}
