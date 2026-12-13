/**
 * 媒体目录属主契约回归：bootstrap/deploy 修复、doctor 检查、lib 常量同源。
 *
 * 职责：静态锁定媒体目录（`/data/files`、`objects`、`tmp`）由 bootstrap 与 deploy 以
 * 应用容器 uid/gid 幂等修复，doctor 只读检查同一口径；避免再次出现 root 属主前缀
 * 导致 worker 按内容哈希 mkdir 时 `EACCES`。
 *
 * 边界：不创建/修改宿主目录、不执行 bootstrap/deploy/doctor；只读取控制面源文本。
 * 真实权限修复由 `.51` 受控执行验证，生产只读核查不在本测试内。
 *
 * 依赖方向：Node 内置模块 + Vitest；由 `ops test --profile ci` 的 unit 适配器执行。
 *
 * 关键不变量：应用容器固定 1000:1000；修复只改目录属主；deploy 在镜像替换前执行；
 * doctor 对固定子目录与对象树目录都使用数字 uid/gid 比较。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/** 仓库根目录。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** 读取仓库内文本文件。 */
function read(relativePath: string): string {
  return readFileSync(`${REPO_ROOT}${relativePath}`, 'utf8');
}

describe('媒体目录属主契约', () => {
  const lib = read('/infra/prod/scripts/_lib.sh');
  const bootstrap = read('/infra/prod/scripts/ops-bootstrap.sh');
  const deploy = read('/infra/prod/scripts/deploy.sh');
  const doctor = read('/infra/prod/scripts/ops-doctor.sh');

  it('lib 固定应用容器 uid/gid 与媒体目录，三处脚本同源', () => {
    expect(lib).toContain('OPS_APP_UID=1000');
    expect(lib).toContain('OPS_APP_GID=1000');
    expect(lib).toContain('OPS_MEDIA_DIR="$ROOT/data/files"');
    expect(bootstrap).toContain('"$OPS_MEDIA_DIR"');
    expect(deploy).toContain('$OPS_APP_UID:$OPS_APP_GID');
    expect(doctor).toContain('$OPS_APP_UID:$OPS_APP_GID');
  });

  it('bootstrap 创建并幂等修复固定媒体子目录与对象树目录属主', () => {
    expect(bootstrap).toContain('ensure_media_dirs()');
    expect(bootstrap).toContain('$root/objects:755');
    expect(bootstrap).toContain('$root/tmp:755');
    expect(bootstrap).toContain('$root/tmp/uploads:755');
    expect(bootstrap).toContain('stat -c %u:%g');
    expect(bootstrap).toContain('find "$root" -type d');
    expect(bootstrap).toContain('chown "$uid:$gid"');
    expect(bootstrap).toContain('ensure_media_dirs\n');
  });

  it('deploy 在镜像替换前修复媒体目录属主（dry-run 不进入写路径）', () => {
    expect(deploy).toContain('prepare_media_dirs()');
    const mediaStep = deploy.indexOf('step_begin "媒体目录属主"');
    const imageStep = deploy.indexOf('step_begin "镜像加载与单槽替换"');
    expect(mediaStep).toBeGreaterThan(0);
    expect(imageStep).toBeGreaterThan(mediaStep);
    expect(deploy).toContain('find "$root" -type d');
    expect(deploy).toContain('chown "$uid:$gid"');
  });

  it('doctor 只读检查固定子目录与对象树目录属主', () => {
    expect(doctor).toContain('MEDIA_DIR="$GUIWEI_MEDIA_DIR"');
    expect(doctor).toContain('media.tree');
    expect(doctor).toContain('find "$MEDIA_DIR" -type d');
    expect(doctor).toContain('运行 ops bootstrap 修复');
  });
});
