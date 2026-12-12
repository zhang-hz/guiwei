/**
 * AI 真实能力 E2E 的 API 驱动与断言。
 *
 * 职责：用真实 API 会话准备房间/柜体/物品/媒体，调用 `add_item`、`find.parse`、`find.answer`、
 * 用量与配额端点，并用真实 PostgreSQL 的 `ai_usage`/`ai_quotas`/`ai_cache` 校验计量与缓存；
 * 同时覆盖 403、422、429、真实 Provider 失败降级与模型生成运行时不支持的证据采集。
 *
 * 约束：所有成功路径必须来自真实 Provider（DeepSeek）；不得注入 Mock、不得把降级当成功。
 * 请求 ID 由调用方生成并写入日志，便于与 API 日志对齐。
 */
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const requireFromBackend = createRequire(new URL('../../../packages/backend/package.json', import.meta.url));
const pg = requireFromBackend('pg');

/** 调用结果归一。 */
function normalizeResponse(response, requestId) {
  return {
    status: response.status,
    body: response.body,
    headers: response.headers,
    requestId,
    apiRequestId: response.headers.get('x-request-id'),
  };
}

/** 真实 API 客户端（Cookie 会话经请求头桥接，服务端仍做真实鉴权）。 */
export class AiApiClient {
  #baseUrl;
  #cookie = null;
  #prefix;
  #sequence = 0;

  constructor(baseUrl, { prefix = 'ai-e2e' } = {}) {
    this.#baseUrl = baseUrl.replace(/\/+$/u, '');
    this.#prefix = prefix;
  }

  get cookie() {
    return this.#cookie;
  }

  /** 生成可对齐 API 日志的请求 ID。 */
  nextRequestId() {
    this.#sequence += 1;
    return `${this.#prefix}-${this.#sequence}-${randomUUID().slice(0, 8)}`;
  }

  /**
   * 发起一次真实 API 请求。
   *
   * @param {string} method HTTP 方法。
   * @param {string} apiPath `/api/v1` 之后的路径。
   * @param {{data?: unknown, headers?: Record<string,string>, rawBody?: Buffer}} options
   * @returns {Promise<{status:number,body:any,headers:Headers,requestId:string,apiRequestId:string|null}>}
   */
  async request(method, apiPath, { data, headers = {}, rawBody } = {}) {
    const requestId = this.nextRequestId();
    const body = rawBody ?? (data === undefined ? undefined : JSON.stringify(data));
    const response = await fetch(`${this.#baseUrl}/api/v1${apiPath}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(this.#cookie === null ? {} : { cookie: this.#cookie }),
        'x-request-id': requestId,
        ...headers,
      },
      ...(body === undefined ? {} : { body }),
    });
    const setCookies = response.headers.getSetCookie?.() ?? [];
    for (const cookie of setCookies) {
      const match = /__Host-guiwei_sid=([^;]+)/u.exec(cookie);
      if (match) {
        this.#cookie = `__Host-guiwei_sid=${match[1]}`;
      }
    }
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text.length > 0 ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return normalizeResponse({ status: response.status, body: parsed, headers: response.headers }, requestId);
  }

  /** 密码登录并保存真实会话 Cookie。 */
  async login(loginId, password) {
    return this.request('POST', '/auth/login/password', { data: { loginId, password } });
  }

  /**
   * 三段式上传一张图片（真实字节 → 媒体存储 → fileId）。
   *
   * @param {object} options
   * @param {Buffer} options.bytes 图片字节。
   * @param {string} options.fileName 文件名。
   * @param {string} options.mime MIME。
   * @param {string} [options.kind] 文件用途。
   * @param {string} [options.referenceContext] `reference_source` 必填用途。
   * @returns {Promise<{fileId:string,sha256:string,deduped:boolean,requestIds:string[]}>}
   */
  async uploadImage({ bytes, fileName, mime, kind = 'item_photo', referenceContext }) {
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const stamp = `${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
    const begin = await this.request('POST', '/media/uploads', {
      data: {
        fileName,
        mime,
        sizeBytes: bytes.length,
        sha256,
        kind,
        ...(referenceContext === undefined ? {} : { referenceContext }),
      },
      headers: { 'Idempotency-Key': `ai-e2e-upload-${kind}-${stamp}` },
    });
    if (begin.status !== 201) {
      throw new Error(`媒体上传会话创建失败：HTTP ${begin.status} ${JSON.stringify(begin.body).slice(0, 300)}`);
    }
    const upload = begin.body;
    const contentUrl = String(upload.contentUrl).startsWith('http')
      ? String(upload.contentUrl)
      : `${this.#baseUrl}${upload.contentUrl}`;
    const put = await fetch(contentUrl, {
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        ...(this.#cookie === null ? {} : { cookie: this.#cookie }),
        'x-request-id': this.nextRequestId(),
      },
      body: bytes,
    });
    if (put.status !== 200) {
      throw new Error(`媒体内容写入失败：HTTP ${put.status}`);
    }
    const complete = await this.request('POST', `/media/uploads/${upload.uploadId}/complete`, {
      data: { sha256 },
      headers: { 'Idempotency-Key': `ai-e2e-complete-${kind}-${stamp}` },
    });
    if (complete.status !== 201) {
      throw new Error(`媒体上传提交失败：HTTP ${complete.status} ${JSON.stringify(complete.body).slice(0, 300)}`);
    }
    return {
      fileId: complete.body.fileId,
      sha256,
      deduped: complete.body.deduped === true,
      requestIds: [begin.requestId, complete.requestId],
    };
  }

  /** 读取家庭 AI 用量。 */
  getUsage() {
    return this.request('GET', '/ai/usage');
  }

  /** 拍照识别。 */
  recognize(fileId, hint = null) {
    return this.request('POST', '/ai/recognize', { data: { fileId, hint } });
  }

  /** AI 找物。 */
  find(q, limit = 20) {
    return this.request('POST', '/ai/search', { data: { q, limit } });
  }

  /** 关键词检索（用于等待索引可见）。 */
  search(q, limit = 20) {
    return this.request('GET', `/search?q=${encodeURIComponent(q)}&limit=${limit}`);
  }

  /** 任务详情。 */
  getJob(jobId) {
    return this.request('GET', `/jobs/${jobId}`);
  }

  /** 家庭详情（用于 If-Match 版本）。 */
  getFamily() {
    return this.request('GET', '/family');
  }

  /** 修改家庭设置（真实管理端点）。 */
  patchFamily(patch, version) {
    return this.request('PATCH', '/family', {
      data: patch,
      headers: { 'If-Match': `W/"${version}"` },
    });
  }

  /** 读取柜体场景，取第一个格位 key。 */
  getCabinetScene(cabinetId) {
    return this.request('GET', `/cabinets/${cabinetId}/scene`);
  }
}

/** 等待检索索引可见（worker 消费 search.index.item）。 */
export async function waitForSearchIndex(client, itemId, query, { timeoutMs = 30_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await client.search(query);
    const items = Array.isArray(response.body?.items) ? response.body.items : [];
    if (items.some((item) => item.itemId === itemId || item.id === itemId)) {
      return { indexed: true, attempts: Math.ceil((Date.now() - (deadline - timeoutMs)) / 400), response };
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return { indexed: false, attempts: Math.ceil(timeoutMs / 400) };
}

/** 连接真实开发库（只用于断言，不写业务数据；测试账号数据在结束时清理）。 */
export async function connectDatabase(connectionString) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  return client;
}

/** 读取本家庭最近的 AI 用量行（按时间倒序）。 */
export async function readUsageRows(db, familyId, limit = 20) {
  const result = await db.query(
    `SELECT kind, provider, model, call_version, latency_ms, status, cache_hit, image_count,
            input_tokens, output_tokens, estimated_cost_micros, created_at
       FROM ai_usage
      WHERE family_id = $1
      ORDER BY created_at DESC
      LIMIT $2`,
    [familyId, limit],
  );
  return result.rows;
}

/** 读取本家庭配额行。 */
export async function readQuotaRows(db, familyId) {
  const result = await db.query(
    'SELECT kind, used, limit_value FROM ai_quotas WHERE family_id = $1 ORDER BY kind',
    [familyId],
  );
  return result.rows;
}

/** 清空本任务的 AI 计量/配额/缓存（测试账号专属，不影响其他家庭）。 */
export async function resetAiState(db, familyId) {
  await db.query('DELETE FROM ai_cache WHERE family_id = $1', [familyId]);
  await db.query('DELETE FROM ai_usage WHERE family_id = $1', [familyId]);
  await db.query('DELETE FROM ai_quotas WHERE family_id = $1', [familyId]);
}

/** 启用家庭 AI 与成员 AI 授予（真实三层可用性数据）。 */
export async function enableFamilyAi(db, familyId) {
  await db.query(
    `UPDATE families
        SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{ai}',
              COALESCE(settings->'ai', '{}'::jsonb) || '{"enabled": true}'::jsonb, true)
      WHERE id = $1`,
    [familyId],
  );
  await db.query('UPDATE family_members SET ai_enabled = true WHERE family_id = $1', [familyId]);
}

/** 断言记录器：失败不抛出，最终由 orchestrator 决定退出码。 */
export class Checker {
  constructor() {
    this.checks = [];
  }

  check(name, condition, detail = null) {
    const passed = condition === true;
    this.checks.push({ name, status: passed ? 'passed' : 'failed', detail });
    return passed;
  }

  blocked(name, reason) {
    this.checks.push({ name, status: 'blocked', detail: reason });
  }

  skip(name, reason) {
    this.checks.push({ name, status: 'blocked', detail: reason });
  }

  get failed() {
    return this.checks.filter((check) => check.status === 'failed').length;
  }

  get blockedCount() {
    return this.checks.filter((check) => check.status === 'blocked').length;
  }
}

/** 从用量行中找指定能力/模型的最近一行。 */
export function findUsage(rows, kind, model = null) {
  return rows.find((row) => row.kind === kind && (model === null || row.model === model)) ?? null;
}

/**
 * 校验调用版本包含 Provider/模型/提示版本。
 *
 * @remarks 提示/schema 版本会随发布递增（如 recognize.v2/schema.v2）；断言只锁定前缀，
 * 不把某一次版本号写死，避免版本升级造成假失败。
 */
export function callVersionMatches(row, { provider, model, prompt }) {
  const promptPrefix = prompt.replace(/\.v\d+$/u, '.');
  return (
    typeof row?.call_version === 'string' &&
    row.call_version.startsWith(`cv1:${provider}/${model}`) &&
    row.call_version.includes(`#p=${promptPrefix}`) &&
    /#s=schema\.v\d+/u.test(row.call_version)
  );
}
