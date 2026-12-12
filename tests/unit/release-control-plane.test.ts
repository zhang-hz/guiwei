/**
 * 控制面发布产物构建的单元测试。
 *
 * 职责：验证控制面文件白名单、清单排序与无时间戳、权限元数据，以及同一输入两次打包的
 * 归档字节一致；不构建镜像/站点、不访问主机、不读取 secrets。
 *
 * 边界：只调用 `scripts/ci/release-control-plane.mjs` 的导出函数；不复制构建逻辑，
 * 不依赖 Docker 或网络。
 *
 * 依赖方向：Node 内置模块 + 构建脚本；由根 Vitest 配置在 `ci` profile 的 unit 适配器中执行。
 *
 * 关键不变量：文件清单必须只包含 `app/infra/prod/` 下的脚本、systemd 单元、compose、env 模板
 * 与对账/补码 SQL；清单内容不含 `builtAt`/日期；归档必须包含 manifest 且两次构建 SHA-256 相同；
 * revision=5 且 capability 含 `bundle-db-sql`/`bundle-data-repair`、不含 Caddy 相关能力。
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/** 仓库根目录。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** 控制面归档文件名前缀。 */
const ARCHIVE_PREFIX = 'control-plane-';

describe('控制面发布产物', () => {
  it('文件集合限定在安装白名单且排序稳定', async () => {
    // @ts-expect-error 构建脚本是无类型声明的 .mjs，测试以运行时导出契约为准
    const module = await import('../../scripts/ci/release-control-plane.mjs');
    const files = module.collectControlPlaneFiles(REPO_ROOT);
    expect(files.length).toBeGreaterThan(20);
    const paths = files.map((file: { installPath: string }) => file.installPath);
    const codePointOrder = (left: string, right: string) =>
      left < right ? -1 : left > right ? 1 : 0;
    expect(paths).toEqual([...paths].sort(codePointOrder));
    expect(paths).toContain('app/infra/prod/scripts/ops.sh');
    expect(paths).toContain('app/infra/prod/scripts/control-plane-install.py');
    expect(paths).toContain('app/infra/prod/docker-compose.yml');
    expect(paths).toContain('app/infra/prod/docker-compose.renderer.yml');
    expect(paths).toContain('app/infra/prod/systemd/guiwei-ops-control.service');
    for (const file of files) {
      expect(file.installPath).toMatch(/^app\/infra\/prod\//u);
      expect(['script', 'systemd', 'compose', 'template', 'sql']).toContain(file.kind);
      expect(file.mode).toBe(file.kind === 'script' ? '0755' : '0644');
    }
    expect(paths.some((path: string) => path.includes('/infra/caddy/'))).toBe(false);
    expect(paths.some((path: string) => path.includes('/tests/'))).toBe(false);
    expect(paths.some((path: string) => path.includes('/ci/'))).toBe(false);
  });

  it('清单不含时间戳且同一 commit 稳定', async () => {
    // @ts-expect-error 构建脚本是无类型声明的 .mjs，测试以运行时导出契约为准
    const module = await import('../../scripts/ci/release-control-plane.mjs');
    const files = module.collectControlPlaneFiles(REPO_ROOT);
    const first = module.buildControlPlaneManifest({
      releaseId: 'local-test00000001',
      commit: 'a'.repeat(40),
      files,
    });
    const second = module.buildControlPlaneManifest({
      releaseId: 'local-test00000001',
      commit: 'a'.repeat(40),
      files,
    });
    expect(first.manifestText).toBe(second.manifestText);
    expect(first.aggregateSha256).toBe(second.aggregateSha256);
    expect(first.manifestText).not.toContain('builtAt');
    const manifestPaths = first.manifest.files.map((entry: { path: string }) => entry.path);
    expect(manifestPaths).toEqual(
      manifestPaths.slice().sort((left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0)),
    );
    expect(first.manifest.owner).toBe('root:root');
    expect(first.manifest.counts.script).toBeGreaterThan(0);
    expect(first.manifest.counts.caddy).toBeUndefined();
    expect(first.manifest.revision).toBe(5);
    expect(first.manifest.capabilities).toEqual([...module.CONTROL_PLANE_CAPABILITIES]);
    expect(first.manifest.capabilities).not.toContain('bundle-caddyfile');
    expect(first.manifest.capabilities).toContain('bundle-db-sql');
    expect(first.manifest.capabilities).toContain('bundle-data-repair');
    // 控制面归档必须包含全部 reconcile SQL（01–06 + 07a–07g 共 13 个）与 3 个 repair SQL（补码 + 漂移修复）。
    const sqlFiles = files.filter((file: { kind: string }) => file.kind === 'sql');
    expect(sqlFiles).toHaveLength(16);
    const sqlPaths = sqlFiles.map((file: { installPath: string }) => file.installPath);
    expect(sqlPaths).toContain('app/infra/prod/sql/reconcile/01_references.sql');
    expect(sqlPaths).toContain('app/infra/prod/sql/reconcile/07a_code_format.sql');
    expect(sqlPaths).toContain('app/infra/prod/sql/reconcile/07g_prints.sql');
    expect(sqlPaths).toContain('app/infra/prod/sql/repair/backfill_label_codes.sql');
    expect(sqlPaths).toContain('app/infra/prod/sql/repair/repair_file_refs_orphans.sql');
    expect(sqlPaths).toContain('app/infra/prod/sql/repair/repair_expired_rows.sql');
    expect(first.manifest.counts.sql).toBe(16);
    // 控制面脚本必须随包安装 SQL 完整性清单库（doctor/drill/restore 共用）。
    expect(manifestPaths).toContain('app/infra/prod/scripts/_label_sql.sh');
  });

  it('同一输入两次打包得到相同归档字节', async () => {
    // @ts-expect-error 构建脚本是无类型声明的 .mjs，测试以运行时导出契约为准
    const module = await import('../../scripts/ci/release-control-plane.mjs');
    const firstDir = mkdtempSync(join(tmpdir(), 'guiwei-cp-build-a-'));
    const secondDir = mkdtempSync(join(tmpdir(), 'guiwei-cp-build-b-'));
    try {
      const steps: unknown[] = [];
      const options = {
        logsDir: firstDir,
        steps,
        releaseId: 'local-test00000001',
        commit: 'a'.repeat(40),
      };
      const first = await module.buildControlPlanePackage({
        ...options,
        stagingDir: firstDir,
        logsDir: firstDir,
      });
      const second = await module.buildControlPlanePackage({
        ...options,
        stagingDir: secondDir,
        logsDir: secondDir,
        steps: [],
      });
      expect(first.fileName.startsWith(ARCHIVE_PREFIX)).toBe(true);
      expect(first.metadata.manifestSha256).toBe(second.metadata.manifestSha256);
      expect(first.metadata.aggregateSha256).toBe(second.metadata.aggregateSha256);
      expect(first.metadata.fileCount).toBe(second.metadata.fileCount);
      const firstBytes = readFileSync(first.outputPath);
      const secondBytes = readFileSync(second.outputPath);
      expect(firstBytes.equals(secondBytes)).toBe(true);
    } finally {
      rmSync(firstDir, { recursive: true, force: true });
      rmSync(secondDir, { recursive: true, force: true });
    }
  });
});
