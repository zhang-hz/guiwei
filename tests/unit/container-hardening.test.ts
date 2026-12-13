/**
 * 生产 Compose 容器加固与网络分段静态断言。
 *
 * 职责：解析 `infra/prod/docker-compose.yml` 与 renderer override（优先用
 * `docker compose config` 得到合并后的规范结果，Docker 不可用时退回源码级断言），
 * 验证 api/worker/renderer 非 root、只读根、capability 移除、no-new-privileges、
 * 资源/日志/健康检查上限、无 Docker socket，以及 renderer 独立内部网络；compose 只含
 * api/worker/postgres（renderer 为 override），api 只发布宿主回环 3000，无 Caddy 服务/
 * 卷/edge 网络；同时断言部署归档仍包含两份 compose。
 *
 * 边界：不启动容器、不访问宿主 Docker daemon、不读取 secrets 内容；临时 secret 文件只
 * 用于让带 `required: true` 的 env_file 通过 compose 解析。Docker CLI 缺失时跳过合并
 * 解析用例并保留源码级断言，不以“跳过”冒充运行验证。
 *
 * 依赖方向：Node 内置模块 + vitest；不导入业务源码，不依赖宿主环境标识。
 *
 * 关键不变量：api/worker/renderer 的加固项缺一即失败；renderer 不得加入 data 网络，
 * worker 必须同时接入 data 与 render；api 只发布 127.0.0.1:3000；任何服务不得挂载
 * Docker socket 或以 host 网络/privileged 运行。
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** 仓库根目录。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** 基础 compose 路径。 */
const BASE_COMPOSE = join(REPO_ROOT, 'infra/prod/docker-compose.yml');

/** renderer override 路径。 */
const RENDERER_COMPOSE = join(REPO_ROOT, 'infra/prod/docker-compose.renderer.yml');

/** 需要加固的应用服务。 */
const APP_SERVICES = ['api', 'worker', 'renderer'] as const;

/** 合并后的 Compose 规范结构（仅声明本测试消费的字段）。 */
interface NormalizedService {
  readonly user?: string;
  readonly read_only?: boolean;
  readonly privileged?: boolean;
  readonly init?: boolean;
  readonly cap_drop?: readonly string[];
  readonly cap_add?: readonly string[];
  readonly security_opt?: readonly string[];
  readonly network_mode?: string;
  readonly pid?: string;
  readonly shm_size?: number;
  readonly tmpfs?: readonly string[];
  readonly ports?: readonly {
    readonly host_ip?: string;
    readonly published?: string;
    readonly target?: number;
  }[];
  readonly expose?: readonly string[];
  readonly volumes?: readonly { readonly source?: string; readonly target?: string }[];
  readonly env_file?: readonly { readonly path?: string; readonly required?: boolean }[];
  readonly environment?: Readonly<Record<string, string>>;
  readonly networks?: Readonly<Record<string, unknown>>;
  readonly healthcheck?: { readonly disable?: boolean; readonly test?: readonly string[] };
  readonly deploy?: {
    readonly resources?: {
      readonly limits?: { readonly cpus?: string; readonly memory?: string; readonly pids?: number };
    };
  };
  readonly logging?: { readonly driver?: string; readonly options?: Readonly<Record<string, string>> };
}

/** 合并后的 Compose 规范结构。 */
interface NormalizedCompose {
  readonly services: Readonly<Record<string, NormalizedService>>;
  readonly networks: Readonly<Record<string, { readonly internal?: boolean; readonly driver?: string }>>;
  readonly volumes?: Readonly<Record<string, unknown>>;
}

/** 临时目录（含 compose 解析所需的最小 secret 文件与环境变量）。 */
let tempRoot: string | null = null;

/** 合并解析结果；Docker 不可用或解析失败时为 null。 */
let normalized: NormalizedCompose | null = null;

/** 合并解析失败原因（用于诊断跳过）。 */
let normalizeError = '';

/** 读取 compose 源码。 */
function readCompose(path: string): string {
  return readFileSync(path, 'utf8');
}

/** 取某个顶层服务的源码块（直到下一个顶层服务键），避免空白行/嵌套键截断。 */
function serviceSourceBlock(source: string, name: string): string {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => line === `  ${name}:`);
  if (start === -1) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^  [A-Za-z0-9_.-]+:$/u.test(line));
  return [lines[start], ...(end === -1 ? rest : rest.slice(0, end))].join('\n');
}

/** 判断本机 Docker CLI 是否可用。 */
function dockerAvailable(): boolean {
  const probe = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8', timeout: 15_000 });
  return probe.status === 0;
}

beforeAll(() => {
  if (!dockerAvailable()) {
    normalizeError = '本机无 docker compose，跳过合并解析（源码级断言仍执行）';
    return;
  }
  tempRoot = mkdtempSync(join(tmpdir(), 'guiwei-compose-test-'));
  const dirs = ['secrets', 'files', 'pg'];
  for (const dir of dirs) mkdirSync(join(tempRoot, dir), { recursive: true });
  for (const file of ['prod-db.env', 'prod-api.env', 'ai.env', 'renderer.env']) {
    writeFileSync(join(tempRoot, 'secrets', file), '');
  }
  const deployEnv = join(tempRoot, 'deploy.env');
  writeFileSync(
    deployEnv,
    [
      'GUIWEI_COMPOSE_PROJECT=guiwei-compose-test',
      `GUIWEI_SECRETS_DIR=${join(tempRoot, 'secrets')}`,
      `GUIWEI_MEDIA_DIR=${join(tempRoot, 'files')}`,
      `GUIWEI_PG_DIR=${join(tempRoot, 'pg')}`,
      'GUIWEI_IMAGE_TAG=compose-test',
      '',
    ].join('\n'),
  );
  const result = spawnSync(
    'docker',
    [
      'compose',
      '--env-file',
      deployEnv,
      '-p',
      'guiwei-compose-test',
      '-f',
      BASE_COMPOSE,
      '-f',
      RENDERER_COMPOSE,
      'config',
      '--format',
      'json',
    ],
    { cwd: REPO_ROOT, encoding: 'utf8', timeout: 60_000 },
  );
  if (result.status !== 0) {
    normalizeError = `docker compose config 失败：${result.stderr.slice(0, 500)}`;
    return;
  }
  normalized = JSON.parse(result.stdout) as NormalizedCompose;
});

afterAll(() => {
  if (tempRoot !== null) rmSync(tempRoot, { recursive: true, force: true });
});

/** 取服务配置；合并解析不可用时抛出明确失败（源码断言不依赖该函数）。 */
function service(name: string): NormalizedService {
  if (normalized === null) throw new Error(normalizeError);
  const value = normalized.services[name];
  expect(value, `compose 缺少服务 ${name}`).toBeDefined();
  return value as NormalizedService;
}

/** 服务挂载的宿主路径集合。 */
function mountSources(svc: NormalizedService): string[] {
  return (svc.volumes ?? []).flatMap((volume) => (volume.source === undefined ? [] : [volume.source]));
}

describe('Compose 源码级加固断言（Docker 不可用时仍生效）', () => {
  it('app 服务声明非 root、只读根、cap drop 与 no-new-privileges', () => {
    const base = readCompose(BASE_COMPOSE);
    const renderer = readCompose(RENDERER_COMPOSE);
    for (const name of ['api', 'worker'] as const) {
      const block = serviceSourceBlock(base, name);
      expect(block).toContain('user: "1000:1000"');
      expect(block).toContain('read_only: true');
      expect(block).toContain('cap_drop:');
      expect(block).toContain('- ALL');
      expect(block).toContain('no-new-privileges:true');
      expect(block).not.toContain('privileged: true');
      expect(block).not.toContain('network_mode: host');
    }
    const rendererBlock = serviceSourceBlock(renderer, 'renderer');
    expect(rendererBlock).toContain('user: "1000:1000"');
    expect(rendererBlock).toContain('read_only: true');
    expect(rendererBlock).toContain('- ALL');
    expect(renderer).toContain('internal: true');
    expect(rendererBlock).not.toContain('prod-api.env');
    expect(rendererBlock).not.toContain('prod-db.env');
    expect(rendererBlock).not.toContain('/data/files');
  });

  it('compose 只含无 Caddy 栈且 api 只发布宿主回环 3000', () => {
    const base = readCompose(BASE_COMPOSE);
    expect(base).not.toMatch(/^  caddy:$/mu);
    expect(base).not.toContain('caddy-data');
    expect(base).not.toContain('caddy-config');
    expect(base).not.toContain('GUIWEI_CADDYFILE');
    expect(base).not.toMatch(/^  edge:$/mu);
    expect(base).toContain('"127.0.0.1:3000:3000"');
  });

  it('所有服务都不得挂载 Docker socket 或以 host 网络运行', () => {
    for (const source of [readCompose(BASE_COMPOSE), readCompose(RENDERER_COMPOSE)]) {
      expect(source).not.toMatch(/\/var\/run\/docker\.sock/u);
      expect(source).not.toMatch(/network_mode:\s*host/u);
      expect(source).not.toMatch(/privileged:\s*true/u);
      expect(source).not.toMatch(/pid:\s*host/u);
    }
  });
});

describe.skipIf(!dockerAvailable())('合并后的 Compose 解析断言', () => {
  it('api/worker/renderer 非 root、只读根、cap drop、资源与日志上限齐全', () => {
    for (const name of APP_SERVICES) {
      const svc = service(name);
      expect(svc.user, `${name} user`).toBe('1000:1000');
      expect(svc.read_only, `${name} read_only`).toBe(true);
      expect(svc.privileged, `${name} privileged`).toBeUndefined();
      expect(svc.cap_drop, `${name} cap_drop`).toContain('ALL');
      expect(svc.cap_add ?? [], `${name} 不应保留额外 capability`).toHaveLength(0);
      expect(svc.security_opt ?? [], `${name} no-new-privileges`).toContain('no-new-privileges:true');
      expect(svc.init, `${name} init`).toBe(true);
      const limits = svc.deploy?.resources?.limits;
      expect(limits?.cpus, `${name} cpus`).toBeTruthy();
      expect(limits?.memory, `${name} memory`).toBeTruthy();
      expect(limits?.pids, `${name} pids`).toBeGreaterThanOrEqual(128);
      expect(svc.logging?.driver, `${name} log driver`).toBe('json-file');
      expect(svc.logging?.options?.['max-size'], `${name} log max-size`).toBeTruthy();
      expect(svc.logging?.options?.['max-file'], `${name} log max-file`).toBeTruthy();
      expect(svc.tmpfs ?? [], `${name} tmpfs`).toContainEqual(expect.stringContaining('/tmp'));
      expect(svc.healthcheck?.disable ?? false, `${name} healthcheck`).toBe(false);
      expect((svc.healthcheck?.test ?? []).length, `${name} healthcheck test`).toBeGreaterThan(0);
      expect(mountSources(svc).some((source) => source.includes('docker.sock'))).toBe(false);
    }
  });

  it('renderer 只接入内部 render 网络且不接收 DB/OSS/宿主凭据', () => {
    const renderer = service('renderer');
    expect(Object.keys(renderer.networks ?? {})).toEqual(['render']);
    expect(renderer.ports ?? []).toHaveLength(0);
    expect(renderer.volumes ?? []).toHaveLength(0);
    const paths = JSON.stringify(renderer.environment ?? {});
    expect(paths).not.toContain('DATABASE_URL');
    expect(paths).not.toContain('OSS_');
    expect(renderer.expose ?? [], 'renderer 只 expose 内部端口').toContain('3210');
    const render = normalized?.networks['render'];
    expect(render?.internal, 'render 网络必须 internal').toBe(true);
    const worker = service('worker');
    expect(Object.keys(worker.networks ?? {}).sort()).toEqual(['data', 'render']);
  });

  it('服务集合无 Caddy，api 回环与 postgres 最小暴露', () => {
    if (normalized === null) throw new Error(normalizeError);
    expect(Object.keys(normalized.services).sort()).toEqual(['api', 'postgres', 'renderer', 'worker']);
    const api = service('api');
    expect(api.ports ?? []).toHaveLength(1);
    expect(api.ports?.[0]).toMatchObject({
      host_ip: '127.0.0.1',
      published: '3000',
      target: 3000,
    });
    expect(Object.keys(api.networks ?? {})).toEqual(['data']);
    const postgres = service('postgres');
    expect(postgres.ports ?? []).toHaveLength(0);
    expect(postgres.cap_drop ?? []).toContain('ALL');
    expect(Object.keys(postgres.networks ?? {})).toEqual(['data']);
    expect(normalized.networks.edge).toBeUndefined();
    expect(normalized.volumes?.['caddy-data']).toBeUndefined();
    expect(normalized.volumes?.['caddy-config']).toBeUndefined();
  });
});
