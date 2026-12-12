/**
 * secrets 权限、禁止读取方式与日志/审计脱敏的静态契约测试。
 *
 * 职责：断言宿主 bootstrp/doctor 对 secrets 目录与文件、deploy.env 的 600/root 契约；
 * 断言脚本不 source secrets、不 cat/printenv 敏感键、不开启 shell trace；断言审计写入前
 * 经过宿主 redact.py；断言应用日志器注入文本脱敏与错误序列化；断言 5xx 响应不回显堆栈。
 *
 * 边界：不读取 secrets 内容、不以 root 执行宿主脚本、不启动容器；只做源码级断言。
 *
 * 依赖方向：Node 内置模块 + vitest；不导入业务源码。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/** 仓库根目录。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** 读取仓库文件。 */
function read(relativePath: string): string {
  return readFileSync(join(REPO_ROOT, relativePath), 'utf8');
}

/** 宿主机脚本清单：所有写路径与公共库。 */
const HOST_SCRIPTS = [
  'infra/prod/scripts/_lib.sh',
  'infra/prod/scripts/ops-bootstrap.sh',
  'infra/prod/scripts/ops-doctor.sh',
  'infra/prod/scripts/ops-backup.sh',
  'infra/prod/scripts/ops-backup-local.sh',
  'infra/prod/scripts/ops-verify.sh',
  'infra/prod/scripts/ops-restore.sh',
  'infra/prod/scripts/deploy.sh',
  'infra/prod/scripts/rollback.sh',
  'infra/prod/scripts/cdn.sh',
  'infra/prod/scripts/_oss.sh',
] as const;

describe('secrets 与 deploy.env 权限契约', () => {
  it('两套环境的 deploy.env 都是 0600', () => {
    const lib = read('infra/prod/scripts/_lib.sh');
    const production = lib.slice(lib.indexOf('if [ "$OPS_ENV_NAME" = "production" ]'), lib.indexOf('fi', lib.indexOf('OPS_DEPLOY_ENV_MODE')));
    expect(production.match(/OPS_DEPLOY_ENV_MODE=600/gu)?.length).toBe(2);
    expect(production).not.toMatch(/OPS_DEPLOY_ENV_MODE=644/u);
  });

  it('bootstrap 创建/修复 secrets 目录与文件为 root 600/700，并校验 deploy.env 属主', () => {
    const bootstrap = read('infra/prod/scripts/ops-bootstrap.sh');
    expect(bootstrap).toContain('ensure_owner()');
    expect(bootstrap).toContain('ensure_dir "$SECRETS_DIR" 700 "root:root"');
    expect(bootstrap).toContain('ensure_mode "$SECRETS_DIR/$secret" 600');
    expect(bootstrap).toContain('ensure_owner "$SECRETS_DIR/$secret" "secrets/$secret" "root:root"');
    expect(bootstrap).toContain('ensure_owner "$ENV_FILE" "deploy.env" "root:root"');
    expect(bootstrap).toContain('install -m "$OPS_DEPLOY_ENV_MODE" -o root -g root');
    // 入口 Caddy 由服务器 ops 承载，bootstrap 不创建任何 Caddy 配置目录。
    expect(bootstrap).not.toContain('infra/caddy');
  });

  it('doctor 对 secrets 目录/文件与 deploy.env 校验属主与模式', () => {
    const doctor = read('infra/prod/scripts/ops-doctor.sh');
    expect(doctor).toContain('check_owner "secrets_owner" "$SECRETS_DIR" "root:root"');
    expect(doctor).toContain('check_owner deploy_env.owner "$ENV_FILE" "root:root"');
    expect(doctor).toContain('（期望 600）');
    expect(doctor).toContain('（期望 root:root）');
    // 入口 Caddy 不属于本仓库交付面，doctor 不再检查 Caddyfile/挂载。
    expect(doctor).not.toContain('infra/caddy');
    expect(doctor).not.toContain('caddy_source');
    expect(doctor).toContain('control_plane_state');
  });
});

describe('禁止 source/打印 secrets', () => {
  it('宿主脚本不 source secrets/env、不开启 shell trace', () => {
    for (const path of HOST_SCRIPTS) {
      const source = read(path);
      expect(source, `${path} 不应 source secrets`).not.toMatch(/(?:^|\s)(?:source|\.)\s+[^\n]*secrets/imu);
      expect(source, `${path} 不应 source .env`).not.toMatch(/(?:^|\s)(?:source|\.)\s+[^\n]*\.env\b/imu);
      expect(source, `${path} 不应开启 set -x`).not.toMatch(/(?:^|\n)\s*set\s+-[a-z]*x/u);
    }
  });

  it('宿主脚本不 cat/printenv 敏感键', () => {
    for (const path of HOST_SCRIPTS) {
      const source = read(path);
      expect(source, `${path} 不应 cat secrets`).not.toMatch(/\bcat\b[^\n]*\$SECRETS_DIR/u);
      expect(source, `${path} 不应打印敏感环境变量`).not.toMatch(
        /\bprintenv\s+[^\n]*(?:PASSWORD|SECRET|TOKEN|API_KEY|ACCESS_KEY|SESSION)/u,
      );
      expect(source, `${path} 不应 echo 敏感变量`).not.toMatch(
        /\b(?:echo|printf)\b[^\n]*\$\{?[A-Z_]*(?:PASSWORD|SECRET|TOKEN|API_KEY|ACCESS_KEY)[A-Z_]*/u,
      );
    }
  });

  it('backup/verify/cdn 关键操作退出时写审计', () => {
    const audited = [
      ['infra/prod/scripts/ops-backup.sh', 'ops_audit_append backup'],
      ['infra/prod/scripts/ops-verify.sh', 'ops_audit_append verify'],
      ['infra/prod/scripts/cdn.sh', 'ops_audit_append "cdn.$ACTION"'],
    ] as const;
    for (const [path, action] of audited) {
      expect(read(path), path).toContain(action);
    }
    expect(read('infra/prod/scripts/cdn.sh')).toContain('trap cdn_cleanup EXIT');
    expect(read('infra/prod/scripts/cdn.sh')).toContain('CDN_AUDIT=1');
  });

  it('审计写入前调用宿主脱敏模块', () => {
    const lib = read('infra/prod/scripts/_lib.sh');
    const audit = lib.slice(lib.indexOf('ops_audit_append()'), lib.indexOf('\n}', lib.indexOf('ops_audit_append()')));
    expect(audit).toContain('from redact import redact_text');
    expect(audit).toContain("redact_text(summary or '')");
    expect(audit).toContain("redact_text(target or '')");
    expect(read('infra/prod/scripts/redact.py')).toContain('def redact_text');
  });
});

describe('应用日志与错误响应脱敏', () => {
  it('日志器注入文本脱敏与错误序列化', () => {
    const logger = read('packages/backend/src/observability/logger.ts');
    expect(logger).toContain("import { redactSensitiveText } from './redaction.js'");
    expect(logger).toContain('serializers:');
    expect(logger).toContain('redactSensitiveText(error.message)');
    expect(logger).toContain('msg: redactSensitiveText(object.msg)');
  });

  it('日志脱敏清单覆盖密码、Cookie、token、恢复码、OSS 与连接串', () => {
    const config = read('packages/backend/src/config.ts');
    const block = config.slice(config.indexOf('export const LOG_REDACT_PATHS'), config.indexOf('];', config.indexOf('export const LOG_REDACT_PATHS')));
    for (const key of [
      'authorization',
      'cookie',
      'password',
      'token',
      'recoveryCode',
      'DATABASE_URL',
      'SESSION_SECRET',
      'OSS_ACCESS_KEY_ID',
      'OSS_ACCESS_KEY_SECRET',
      'apiKey',
    ]) {
      expect(block, key).toContain(key);
    }
  });

  it('未预期异常响应只返回稳定错误码与通用文案', () => {
    const errors = read('apps/api/src/plugins/errors.ts');
    expect(errors).toContain("buildProblem('INTERNAL', '服务内部错误，请稍后用 requestId 排查'");
    expect(errors).not.toMatch(/detail:\s*error\.stack/u);
    expect(errors).not.toMatch(/reply\.send\(error\)/u);
  });
});
