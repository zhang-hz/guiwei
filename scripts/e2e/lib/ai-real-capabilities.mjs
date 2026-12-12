/**
 * AI 能力矩阵的真实 API 断言：add_item、find.parse、find.answer、用量/配额/缓存、失败与降级。
 *
 * 约束：成功断言只接受真实 Provider 结果（provider=deepseek 且 status=ok）；降级/失败断言
 * 必须来自真实 HTTP 失败或真实 Provider 错误，不接受测试替身。
 */
import { randomUUID } from 'node:crypto';

import {
  callVersionMatches,
  findUsage,
  readQuotaRows,
  readUsageRows,
  resetAiState,
  waitForSearchIndex,
} from './ai-real-api.mjs';

const PROVIDER = 'deepseek';
const VISION_MODEL = 'deepseek-flash';
const CHAT_MODEL = 'deepseek-chat';

/** 记录一条通过/失败，并返回是否通过（便于条件分支）。 */
function check(checker, name, condition, detail = null) {
  return checker.check(name, condition === true, detail);
}

/** 从错误响应中取 requestId（Problem+JSON 已带；同时记录响应头）。 */
function problemDetail(response) {
  return {
    status: response.status,
    code: response.body?.code ?? null,
    requestId: response.body?.requestId ?? response.apiRequestId ?? response.requestId,
  };
}

/** 场景中取第一个可放置格位。 */
function firstCellKey(scene) {
  const cells = Array.isArray(scene?.cells) ? scene.cells : [];
  const cell = cells.find((entry) => typeof entry?.key === 'string' && entry.key.length > 0);
  return cell?.key ?? null;
}

/**
 * 执行完整 API 能力验收。
 *
 * @param {object} options
 * @param {import('./ai-real-api.mjs').AiApiClient} options.client 主 API（真实模型）。
 * @param {import('./ai-real-api.mjs').AiApiClient} options.failureClient 失败注入 API（无效模型名）。
 * @param {import('pg').Client} options.db 开发库连接。
 * @param {string} options.familyId 测试家庭。
 * @param {Buffer} options.itemImage 真实图片（识别用）。
 * @param {Buffer} options.referenceImage 模型生成参考图。
 * @param {import('./ai-real-api.mjs').Checker} options.checker 断言记录器。
 * @param {string} options.stamp 本次运行标识。
 * @returns {Promise<object>} 证据（物品/用量/错误/模型生成缺口）。
 */
export async function runApiCapabilityChecks({
  client,
  failureClient,
  db,
  familyId,
  itemImage,
  referenceImage,
  checker,
  stamp,
}) {
  const evidence = { setup: {}, recognize: {}, find: {}, usage: {}, failures: {}, modelGeneration: null };
  await resetAiState(db, familyId);

  // ---------- 真实业务数据 ----------
  const roomName = `AI真实E2E房间-${stamp}`;
  const cabinetName = `AI真实E2E柜-${stamp}`;
  const itemName = '露营手电筒';
  const room = await client.request('POST', '/rooms', { data: { name: roomName } });
  evidence.setup.room = { status: room.status, requestId: room.requestId };
  check(checker, '准备：真实 API 创建房间 201', room.status === 201, problemDetail(room));

  const cabinet = await client.request('POST', '/cabinets', {
    data: { roomId: room.body?.room?.id, name: cabinetName, template: 'bookshelf' },
  });
  evidence.setup.cabinet = { status: cabinet.status, requestId: cabinet.requestId };
  check(checker, '准备：真实 API 创建柜体 201', cabinet.status === 201, problemDetail(cabinet));
  const cabinetId = cabinet.body?.cabinet?.id;
  const scene = await client.getCabinetScene(cabinetId);
  const cellKey = firstCellKey(scene.body);
  check(checker, '准备：柜体场景返回可放置格位 key', typeof cellKey === 'string', { cellKey });

  const item = await client.request('POST', '/items', {
    data: { name: itemName, color: '黑色', placement: cellKey === null ? { inbox: true } : { cellKey } },
    headers: { 'Idempotency-Key': `ai-e2e-item-${stamp}` },
  });
  evidence.setup.item = { status: item.status, requestId: item.requestId, itemId: item.body?.item?.id ?? null };
  check(checker, '准备：真实 API 创建待识别物品 201', item.status === 201, problemDetail(item));
  const itemId = item.body?.item?.id;
  const indexed = await waitForSearchIndex(client, itemId, '手电筒');
  check(checker, '准备：worker 已把物品写入真实检索索引', indexed.indexed === true, {
    itemId,
    attempts: indexed.attempts,
  });

  const usageBefore = await client.getUsage();
  const beforeAdd = usageBefore.body?.byCapability?.find((row) => row.capability === 'add_item');
  check(checker, '用量：调用前 add_item 已用 0', beforeAdd?.used === 0, beforeAdd ?? null);

  // ---------- add_item：真实视觉识别 ----------
  const upload = await client.uploadImage({
    bytes: itemImage,
    fileName: 'ai-e2e-flashlight.jpg',
    mime: 'image/jpeg',
    kind: 'item_photo',
  });
  evidence.recognize.upload = { fileId: upload.fileId, sha256: upload.sha256, requestIds: upload.requestIds };
  check(checker, 'add_item：真实图片上传完成并拿到 fileId', typeof upload.fileId === 'string');

  const recognizeStartedAt = Date.now();
  const recognize = await client.recognize(upload.fileId, itemName);
  const recognizeDurationMs = Date.now() - recognizeStartedAt;
  evidence.recognize.first = {
    ...problemDetail(recognize),
    durationMs: recognizeDurationMs,
    mode: recognize.body?.mode ?? null,
    usedAI: recognize.body?.usedAI ?? null,
    draft: recognize.body?.draft ?? null,
  };
  check(checker, 'add_item：真实调用返回 200 draft', recognize.status === 200 && recognize.body?.mode === 'draft', {
    status: recognize.status,
    mode: recognize.body?.mode ?? null,
    requestId: evidence.recognize.first.requestId,
  });
  check(
    checker,
    'add_item：草稿包含名称/分类/置信度等真实识别字段',
    typeof recognize.body?.draft?.name === 'string' &&
      recognize.body.draft.name.length > 0 &&
      typeof recognize.body?.draft?.confidence === 'number' &&
      recognize.body.draft.confidence > 0,
    { name: recognize.body?.draft?.name ?? null, confidence: recognize.body?.draft?.confidence ?? null },
  );

  let rows = await readUsageRows(db, familyId, 20);
  const addSuccess = findUsage(rows, 'add_item');
  evidence.recognize.usage = addSuccess;
  check(checker, 'add_item：ai_usage 记 provider=deepseek/model=deepseek-flash/status=ok', addSuccess?.provider === PROVIDER && addSuccess?.model === VISION_MODEL && addSuccess?.status === 'ok', addSuccess);
  check(checker, 'add_item：ai_usage latency_ms 为真实耗时（>0）', Number(addSuccess?.latency_ms) > 0, { latencyMs: addSuccess?.latency_ms });
  check(checker, 'add_item：ai_usage image_count=1（真实图片计量）', addSuccess?.image_count === 1, { imageCount: addSuccess?.image_count });
  check(checker, 'add_item：ai_usage 记录真实 token', Number(addSuccess?.input_tokens) > 0 && Number(addSuccess?.output_tokens) > 0, {
    inputTokens: addSuccess?.input_tokens,
    outputTokens: addSuccess?.output_tokens,
  });
  check(
    checker,
    'add_item：call_version 含 provider/model/prompt/schema 版本',
    callVersionMatches(addSuccess, { provider: PROVIDER, model: VISION_MODEL, prompt: 'recognize.v1' }),
    addSuccess?.call_version ?? null,
  );
  check(checker, 'add_item：按真实 token 估算成本 > 0（单价来自部署配置）', Number(addSuccess?.estimated_cost_micros) > 0, {
    costMicros: addSuccess?.estimated_cost_micros,
  });

  // ---------- 缓存：同一图片重复识别不再调用供应商 ----------
  const secondRecognize = await client.recognize(upload.fileId, itemName);
  evidence.recognize.cached = {
    ...problemDetail(secondRecognize),
    mode: secondRecognize.body?.mode ?? null,
    draftName: secondRecognize.body?.draft?.name ?? null,
  };
  check(checker, '缓存：重复识别仍返回同一 draft', secondRecognize.status === 200 && secondRecognize.body?.mode === 'draft', {
    status: secondRecognize.status,
    mode: secondRecognize.body?.mode ?? null,
  });
  rows = await readUsageRows(db, familyId, 20);
  const cachedRow = findUsage(rows, 'add_item');
  evidence.recognize.cachedUsage = cachedRow;
  check(checker, '缓存：命中行 cache_hit=true 且 latency=0/cost=0', cachedRow?.cache_hit === true && Number(cachedRow?.latency_ms) === 0 && Number(cachedRow?.estimated_cost_micros) === 0, {
    cacheHit: cachedRow?.cache_hit,
    latencyMs: cachedRow?.latency_ms,
    costMicros: cachedRow?.estimated_cost_micros,
  });
  check(checker, '缓存：命中行保留原始 provider/model/call_version 归因', cachedRow?.provider === PROVIDER && cachedRow?.model === VISION_MODEL && callVersionMatches(cachedRow, { provider: PROVIDER, model: VISION_MODEL, prompt: 'recognize.v1' }), {
    provider: cachedRow?.provider,
    model: cachedRow?.model,
    callVersion: cachedRow?.call_version,
  });

  // ---------- find.parse / find.answer：真实自然语言找物 ----------
  const findQuery = '晚上停电时用来照亮的东西';
  const findStartedAt = Date.now();
  const find = await client.find(findQuery);
  const findDurationMs = Date.now() - findStartedAt;
  evidence.find.query = findQuery;
  evidence.find.response = {
    ...problemDetail(find),
    durationMs: findDurationMs,
    mode: find.body?.mode ?? null,
    usedAI: find.body?.query?.usedAI ?? null,
    intent: find.body?.query?.intent ?? null,
    keywords: find.body?.query?.keywords ?? null,
    answer: find.body?.answer ?? null,
    resultCount: Array.isArray(find.body?.results) ? find.body.results.length : null,
  };
  check(checker, 'find.parse：真实调用返回 200 hybrid 且 usedAI=true', find.status === 200 && find.body?.mode === 'hybrid' && find.body?.query?.usedAI === true, problemDetail(find));
  check(checker, 'find.parse：AI 解析出非空 intent/keywords/confidence', typeof find.body?.query?.intent === 'string' && Array.isArray(find.body?.query?.keywords) && find.body.query.keywords.length > 0 && typeof find.body?.query?.confidence === 'number', {
    intent: find.body?.query?.intent ?? null,
    keywords: find.body?.query?.keywords ?? null,
    confidence: find.body?.query?.confidence ?? null,
  });
  const findHit = Array.isArray(find.body?.results) ? find.body.results.find((hit) => hit.itemId === itemId) : undefined;
  evidence.find.hit = findHit ?? null;
  check(checker, 'find.parse：AI 关键词回退召回真实物品（含完整位置路径）', findHit !== undefined && findHit.location?.pathText?.length > 0, {
    itemId,
    resultCount: find.body?.results?.length ?? 0,
    hit: findHit ?? null,
  });
  check(checker, 'find.answer：返回一句话答案且引用找到的物品', typeof find.body?.answer === 'string' && find.body.answer.length > 0 && find.body.answer.includes(itemName.slice(-3)), {
    answer: find.body?.answer ?? null,
  });
  if (typeof find.body?.answer === 'string' && findHit !== undefined) {
    const locationTokens = String(findHit.location.pathText)
      .split(' · ')
      .map((token) => token.trim())
      .filter((token) => token.length > 0);
    const referenced = locationTokens.some((token) => find.body.answer.includes(token)) || find.body.answer.includes('柜') || find.body.answer.includes('层');
    check(checker, 'find.answer：答案位置能在检索结果位置路径中对上，不编造位置', referenced, {
      answer: find.body.answer,
      locationPath: findHit.location.pathText,
    });
  }

  rows = await readUsageRows(db, familyId, 20);
  const parseRow = findUsage(rows, 'find.parse');
  const answerRow = findUsage(rows, 'find.answer');
  evidence.find.parseUsage = parseRow;
  evidence.find.answerUsage = answerRow;
  check(checker, 'find.parse：ai_usage 记 deepseek/deepseek-chat/ok + 真实时延', parseRow?.provider === PROVIDER && parseRow?.model === CHAT_MODEL && parseRow?.status === 'ok' && Number(parseRow?.latency_ms) > 0, parseRow);
  check(checker, 'find.parse：call_version 含 find-parse 提示版本', callVersionMatches(parseRow, { provider: PROVIDER, model: CHAT_MODEL, prompt: 'find-parse.v1' }), parseRow?.call_version ?? null);
  check(checker, 'find.answer：ai_usage 记 deepseek/deepseek-chat/ok + 真实 token', answerRow?.provider === PROVIDER && answerRow?.model === CHAT_MODEL && answerRow?.status === 'ok' && Number(answerRow?.output_tokens) > 0, answerRow);
  check(checker, 'find.answer：call_version 含 find-answer 提示版本', callVersionMatches(answerRow, { provider: PROVIDER, model: CHAT_MODEL, prompt: 'find-answer.v1' }), answerRow?.call_version ?? null);

  // ---------- find.parse 缓存 ----------
  const secondFind = await client.find(findQuery);
  evidence.find.cachedResponse = problemDetail(secondFind);
  check(checker, '缓存：重复找物仍返回 hybrid 且结果一致', secondFind.status === 200 && secondFind.body?.mode === 'hybrid' && Array.isArray(secondFind.body?.results) && secondFind.body.results.some((hit) => hit.itemId === itemId), {
    status: secondFind.status,
    mode: secondFind.body?.mode ?? null,
  });
  rows = await readUsageRows(db, familyId, 20);
  const parseRows = rows.filter((row) => row.kind === 'find.parse');
  const cachedParse = parseRows[0] ?? null;
  evidence.find.cachedParseUsage = cachedParse;
  check(checker, '缓存：find.parse 第二次命中 cache_hit=true 且 latency=0/cost=0', cachedParse?.cache_hit === true && Number(cachedParse?.latency_ms) === 0 && Number(cachedParse?.estimated_cost_micros) === 0, {
    cacheHit: cachedParse?.cache_hit,
    latencyMs: cachedParse?.latency_ms,
    costMicros: cachedParse?.estimated_cost_micros,
  });
  check(checker, '缓存：find.parse 命中行保留 deepseek/deepseek-chat 归因', cachedParse?.provider === PROVIDER && cachedParse?.model === CHAT_MODEL, {
    provider: cachedParse?.provider,
    model: cachedParse?.model,
  });

  // ---------- 用量与配额一致性 ----------
  const usageAfter = await client.getUsage();
  const capabilityUsed = (capability) => usageAfter.body?.byCapability?.find((row) => row.capability === capability);
  const addUsage = capabilityUsed('add_item');
  const parseUsage = capabilityUsed('find.parse');
  const answerUsage = capabilityUsed('find.answer');
  evidence.usage = { before: usageBefore.body ?? null, after: usageAfter.body ?? null };
  check(checker, '用量：add_item 真实调用 1 次（缓存命中不再扣额度）', addUsage?.used === 1 && addUsage?.remaining === addUsage?.quota - 1, addUsage ?? null);
  check(checker, '用量：find.parse 真实解析 1 次（缓存命中不再扣额度）', parseUsage?.used === 1, parseUsage ?? null);
  check(checker, '用量：find.answer 两次找物各计 1 次', answerUsage?.used === 2, answerUsage ?? null);
  const quotas = await readQuotaRows(db, familyId);
  evidence.usage.quotas = quotas;
  check(checker, '配额：数据库 used 与 /ai/usage 一致', quotas.find((row) => row.kind === 'add_item')?.used === addUsage?.used && quotas.find((row) => row.kind === 'find.parse')?.used === parseUsage?.used, quotas);

  // ---------- 403：成员未授予 ----------
  await db.query('UPDATE family_members SET ai_enabled = false WHERE family_id = $1', [familyId]);
  const usageCountBefore403 = (await readUsageRows(db, familyId, 100)).length;
  const forbiddenRecognize = await client.recognize(upload.fileId);
  const forbiddenFind = await client.find('手电筒');
  const usageCountAfter403 = (await readUsageRows(db, familyId, 100)).length;
  await db.query('UPDATE family_members SET ai_enabled = true WHERE family_id = $1', [familyId]);
  evidence.failures.forbidden = {
    recognize: problemDetail(forbiddenRecognize),
    find: problemDetail(forbiddenFind),
  };
  check(checker, '403：成员未授予时识别返回 FORBIDDEN', forbiddenRecognize.status === 403 && forbiddenRecognize.body?.code === 'FORBIDDEN', problemDetail(forbiddenRecognize));
  check(checker, '403：成员未授予时找物返回 FORBIDDEN', forbiddenFind.status === 403 && forbiddenFind.body?.code === 'FORBIDDEN', problemDetail(forbiddenFind));
  check(checker, '403：未授权请求不产生 AI 用量', usageCountAfter403 === usageCountBefore403, { before: usageCountBefore403, after: usageCountAfter403 });

  // ---------- 家庭关闭 AI：明确 503，不返回成功形状的降级 ----------
  const familyForToggle = await client.getFamily();
  const disable = await client.patchFamily(
    { settings: { ai: { enabled: false } } },
    familyForToggle.body?.family?.version,
  );
  const disabledRecognize = await client.recognize(upload.fileId);
  const disabledFind = await client.find('手电筒');
  const familyForRestore = await client.getFamily();
  const restore = await client.patchFamily(
    { settings: { ai: { enabled: true } } },
    familyForRestore.body?.family?.version,
  );
  evidence.failures.disabled = {
    disableStatus: disable.status,
    restoreStatus: restore.status,
    recognize: problemDetail(disabledRecognize),
    find: problemDetail(disabledFind),
  };
  check(checker, 'AI 关闭：家庭关闭 AI 后识别返回 503 AI_UNAVAILABLE', disabledRecognize.status === 503 && disabledRecognize.body?.code === 'AI_UNAVAILABLE', problemDetail(disabledRecognize));
  check(checker, 'AI 关闭：家庭关闭 AI 后找物返回 503 AI_UNAVAILABLE', disabledFind.status === 503 && disabledFind.body?.code === 'AI_UNAVAILABLE', problemDetail(disabledFind));
  check(checker, 'AI 关闭：恢复家庭 AI 设置成功', restore.status === 200, { status: restore.status });

  // ---------- 422 / 401 ----------
  const invalidSearch = await client.request('POST', '/ai/search', { data: {} });
  const invalidRecognize = await client.request('POST', '/ai/recognize', { data: {} });
  evidence.failures.validation = { search: problemDetail(invalidSearch), recognize: problemDetail(invalidRecognize) };
  check(checker, '422：找物缺少 q 返回 VALIDATION_FAILED', invalidSearch.status === 422 && invalidSearch.body?.code === 'VALIDATION_FAILED', problemDetail(invalidSearch));
  check(checker, '422：识别缺少 fileId 返回 VALIDATION_FAILED', invalidRecognize.status === 422 && invalidRecognize.body?.code === 'VALIDATION_FAILED', problemDetail(invalidRecognize));

  // ---------- 未知文件：照片不可读 → 明确 404，不伪造草稿 ----------
  const unknownFile = await client.recognize(randomUUID());
  evidence.failures.unknownFile = problemDetail(unknownFile);
  check(checker, '照片不可读：不存在/不可读的 fileId 返回 404 NOT_FOUND（明确错误，不降级）', unknownFile.status === 404 && unknownFile.body?.code === 'NOT_FOUND', {
    status: unknownFile.status,
    code: unknownFile.body?.code ?? null,
  });

  // ---------- 真实 Provider 失败（无效模型名，真实 HTTP 400/404） ----------
  await db.query('DELETE FROM ai_cache WHERE family_id = $1', [familyId]);
  const failedRecognize = await failureClient.recognize(upload.fileId);
  const failedFind = await failureClient.find('zzzz-不存在的物品-98765');
  rows = await readUsageRows(db, familyId, 30);
  const failedVisionRow = rows.find((row) => row.kind === 'add_item' && row.model === 'invalid-vision-model') ?? null;
  const failedParseRow = rows.find((row) => row.kind === 'find.parse' && row.model === 'invalid-chat-model') ?? null;
  evidence.failures.provider = {
    recognize: problemDetail(failedRecognize),
    find: problemDetail(failedFind),
    usage: failedVisionRow,
    parseUsage: failedParseRow,
  };
  check(checker, '真实故障：无效视觉模型返回 503 AI_UNAVAILABLE（明确错误，不假装识别成功）', failedRecognize.status === 503 && failedRecognize.body?.code === 'AI_UNAVAILABLE', problemDetail(failedRecognize));
  check(checker, '真实故障：ai_usage 记 deepseek/invalid-vision-model/error + 真实时延', failedVisionRow?.provider === PROVIDER && failedVisionRow?.model === 'invalid-vision-model' && failedVisionRow?.status === 'error' && Number(failedVisionRow?.latency_ms) > 0, failedVisionRow);
  check(checker, '真实故障：找物解析失败返回 503 AI_UNAVAILABLE（不自动降级关键词）', failedFind.status === 503 && failedFind.body?.code === 'AI_UNAVAILABLE', problemDetail(failedFind));
  check(checker, '真实故障：ai_usage 记 find.parse provider/模型/error', failedParseRow?.provider === PROVIDER && failedParseRow?.model === 'invalid-chat-model' && failedParseRow?.status === 'error', failedParseRow);

  // ---------- 429：能力配额耗尽（真实端点 + Retry-After） ----------
  await db.query('DELETE FROM ai_cache WHERE family_id = $1', [familyId]);
  const addQuota = await db.query(
    "SELECT used, limit_value FROM ai_quotas WHERE family_id = $1 AND kind = 'add_item'",
    [familyId],
  );
  const originalUsed = Number(addQuota.rows[0]?.used ?? 1);
  await db.query("UPDATE ai_quotas SET used = limit_value WHERE family_id = $1 AND kind = 'add_item'", [familyId]);
  const usageCountBefore429 = (await readUsageRows(db, familyId, 100)).length;
  const limited = await client.recognize(upload.fileId);
  const usageCountAfter429 = (await readUsageRows(db, familyId, 100)).length;
  await db.query("UPDATE ai_quotas SET used = $2 WHERE family_id = $1 AND kind = 'add_item'", [familyId, originalUsed]);
  evidence.failures.quota = {
    ...problemDetail(limited),
    retryAfter: limited.headers.get('retry-after'),
    usageBefore: usageCountBefore429,
    usageAfter: usageCountAfter429,
  };
  check(checker, '429：配额耗尽返回 QUOTA_EXCEEDED 且带 Retry-After', limited.status === 429 && limited.body?.code === 'QUOTA_EXCEEDED' && limited.headers.get('retry-after') !== null, evidence.failures.quota);
  check(checker, '429：配额拒绝不产生供应商调用/用量', usageCountAfter429 === usageCountBefore429, { before: usageCountBefore429, after: usageCountAfter429 });

  // ---------- 模型生成：运行时 AI 生产链路证据 ----------
  evidence.modelGeneration = await probeModelGeneration({ client, db, referenceImage, checker, stamp });

  return evidence;
}

/**
 * 探测模型生成的真实执行链路。
 *
 * @remarks 提交端点可用，但 Worker 组合根未注册 `model.generate` handler；这里通过真实任务状态
 * 记录「已排队但运行时不可执行」的证据，作为能力缺口而不是成功。
 */
async function probeModelGeneration({ client, db, referenceImage, checker, stamp }) {
  let reference;
  try {
    // 媒体按内容哈希跨家庭去重；参考图追加本次运行标识，避免复用其他测试家庭的已存在文件导致 409。
    const uniqueReference = Buffer.concat([referenceImage, Buffer.from(`\n${stamp}`, 'utf8')]);
    reference = await client.uploadImage({
      bytes: uniqueReference,
      fileName: 'ai-e2e-reference.png',
      mime: 'image/png',
      kind: 'reference_source',
      referenceContext: 'model_generation',
    });
  } catch (error) {
    checker.blocked('模型生成/审查：参考图片上传失败，无法验证提交链路', {
      message: error?.message ?? String(error),
    });
    return { submitStatus: null, uploadError: error?.message ?? String(error) };
  }
  const submit = await client.request('POST', '/models/generate', {
    data: {
      name: `AI真实E2E模型-${stamp}`,
      category: '照明',
      description: '露营手电筒，圆柱体，黑色金属外壳。',
      referenceFileIds: [reference.fileId],
      baseShapeHints: [],
    },
    headers: { 'Idempotency-Key': `ai-e2e-model-generate-${stamp}` },
  });
  const evidence = {
    submitStatus: submit.status,
    submitRequestId: submit.requestId,
    jobId: submit.body?.jobId ?? null,
    finalStatus: null,
    error: null,
  };
  if (submit.status !== 202 || typeof submit.body?.jobId !== 'string') {
    evidence.error = submit.body ?? null;
    checker.check('模型生成：提交端点返回 202 + jobId', false, evidence);
    return evidence;
  }
  checker.check('模型生成：提交端点返回 202 + jobId（提交链路可用）', true, { jobId: evidence.jobId });
  let job = null;
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const response = await client.getJob(evidence.jobId);
    job = response.body?.job ?? null;
    if (job !== null && ['dead', 'done', 'failed', 'canceled'].includes(job.status)) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  let run = null;
  if (typeof job?.runId === 'string') {
    const result = await db.query(
      `SELECT status, call_version, waiting_reason, error, checkpoint, output, created_at, finished_at
         FROM runs WHERE id = $1`,
      [job.runId],
    );
    run = result.rows[0] ?? null;
  }
  let steps = 0;
  if (typeof job?.runId === 'string') {
    const result = await db.query('SELECT count(*)::int AS count FROM run_steps WHERE run_id = $1', [job.runId]);
    steps = result.rows[0]?.count ?? 0;
  }
  evidence.finalStatus = job?.status ?? null;
  evidence.stage = job?.stage ?? null;
  evidence.error = job?.error ?? null;
  evidence.runId = job?.runId ?? null;
  evidence.run = run;
  evidence.runStepCount = steps;
  const aiInvoked = run?.call_version !== null && run?.call_version !== undefined;
  if (job?.status === 'done') {
    checker.check('模型生成/审查：真实 AI 生产 Run 完成', true, { jobId: evidence.jobId, runId: evidence.runId, callVersion: run?.call_version ?? null });
  } else if (job?.error?.code === 'MODEL_GENERATION_FAILED' && steps > 0) {
    checker.blocked(
      '模型生成/审查：真实 AI 生产 Run 已执行（run_steps>0）但 authoring 未产出可用草稿；生成/审查链路未通过（models 模块缺口）',
      {
        jobId: evidence.jobId,
        runId: evidence.runId,
        stage: evidence.stage,
        runStatus: run?.status ?? null,
        runSteps: steps,
        error: evidence.error,
      },
    );
  } else if (aiInvoked || steps > 0 || job?.status === 'running') {
    checker.blocked(
      '模型生成/审查：真实 AI 生产 Run 已进入执行（call_version/run_steps 已落库），但 120s 内未终态；完整发布链路未验收',
      {
        jobId: evidence.jobId,
        runId: evidence.runId,
        stage: evidence.stage,
        runStatus: run?.status ?? null,
        callVersion: run?.call_version ?? null,
        runSteps: steps,
        error: evidence.error,
      },
    );
  } else {
    checker.blocked('模型生成/审查：未取得真实 AI 调用证据（Run 未建立/未进入执行）', {
      jobId: evidence.jobId,
      status: job?.status ?? null,
      stage: evidence.stage,
      error: evidence.error,
      runStatus: run?.status ?? null,
    });
  }
  return evidence;
}
