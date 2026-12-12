/**
 * OpenAPI 统一生成入口：schema 文档 + 前端消费类型。
 *
 * 运行方式（根 scripts）：
 * - `node scripts/openapi-generate.mjs`          生成 openapi.json 与 dto/generated/schema.ts
 * - `node scripts/openapi-generate.mjs --types`  仅生成前端类型
 * - `node scripts/openapi-generate.mjs --check`  只校验生成物是否与注册表一致（CI 漂移门禁）
 *
 * 生成物：
 * - `packages/shared/openapi.json`（提交到仓库）；
 * - `packages/shared/src/dto/generated/schema.ts`（openapi-typescript 产物，标注不手改）。
 *
 * 约束：生成物只能由本脚本产生；`--check` 不写文件，发现漂移以退出码 1 结束。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const openapiPath = join(repoRoot, 'packages', 'shared', 'openapi.json');
const typesPath = join(repoRoot, 'packages', 'shared', 'src', 'dto', 'generated', 'schema.ts');
const schemaScript = join(repoRoot, 'packages', 'shared', 'scripts', 'generate-openapi.ts');

/** tsx CLI 路径（用于直接运行 TS 生成脚本，避免 shell 差异）。 */
const tsxCli = require.resolve('tsx/cli');

/** 读取 openapi-typescript 的 bin 入口（从隔离工具链包解析，使用其锁定的 TypeScript 6）。 */
function resolveOpenApiTypescriptBin() {
  const toolRequire = createRequire(join(repoRoot, 'tools', 'openapi', 'package.json'));
  const packageJsonPath = toolRequire.resolve('openapi-typescript/package.json');
  const packageDir = dirname(packageJsonPath);
  const manifest = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
  const relativeBin =
    typeof manifest.bin === 'string' ? manifest.bin : manifest.bin['openapi-typescript'];
  return join(packageDir, relativeBin);
}

/** 运行子进程；stdio 继承，失败时抛出带命令名的错误。 */
function run(command, args, label) {
  const result = spawnSync(command, args, { cwd: repoRoot, stdio: 'inherit' });
  if (result.status !== 0) {
    throw new Error(`${label} 失败（退出码 ${result.status ?? 'unknown'}）`);
  }
}

const checking = process.argv.includes('--check');
const typesOnly = process.argv.includes('--types');

try {
  if (!typesOnly) {
    run(process.execPath, [tsxCli, schemaScript, ...(checking ? ['--check'] : [])], 'openapi.json 生成');
  }

  if (checking) {
    if (!existsSync(openapiPath)) {
      throw new Error('openapi.json 不存在；请先运行 node scripts/openapi-generate.mjs');
    }
    const temporaryDir = mkdtempSync(join(tmpdir(), 'guiwei-openapi-'));
    const temporaryTypes = join(temporaryDir, 'schema.ts');
    try {
      run(
        process.execPath,
        [resolveOpenApiTypescriptBin(), openapiPath, '-o', temporaryTypes],
        '前端类型生成',
      );
      const expected = readFileSync(temporaryTypes, 'utf8');
      const current = existsSync(typesPath) ? readFileSync(typesPath, 'utf8') : '';
      if (current !== expected) {
        process.stderr.write(
          'dto/generated/schema.ts 与 openapi.json 不一致；请运行 pnpm -w openapi:types 并提交生成物。\n',
        );
        process.exitCode = 1;
      } else {
        process.stdout.write('openapi.json 与 dto/generated/schema.ts 均与 schema 注册表一致。\n');
      }
    } finally {
      rmSync(temporaryDir, { recursive: true, force: true });
    }
  } else {
    run(process.execPath, [resolveOpenApiTypescriptBin(), openapiPath, '-o', typesPath], '前端类型生成');
    process.stdout.write(`前端类型已写入：${typesPath}\n`);
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
