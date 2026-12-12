/**
 * 平台域契约测试样例：合法 DTO 的最小完整对象。
 *
 * 用途：catalog/search/media/models/ai/notify/jobs/admin/home 契约测试共享；
 * 数值与文本只用于校验 schema，不构成产品语义。
 * 约束：仅测试消费（`tsconfig` 与构建排除本目录）。
 */

/** 合法模型条目样例。 */
export const modelEntrySample = {
  id: 'entry-1',
  scope: 'system' as const,
  name: '抽纸箱',
  aliases: ['抽纸'],
  category: 'paper',
  shapeCategory: 'box',
  model: {
    modelId: 'mdl_tissue_box',
    revision: 3,
    formatVersion: 1,
    compilerVersion: '1.2.0',
    contentHash: 'a3f1',
    thumbUrl: '/api/v1/media/fil_thumb/content',
    previewUrls: [],
    documentUrl: '/api/v1/models/mdl_tissue_box/revisions/3/document',
  },
  jobId: null,
  currentRunId: null,
  status: 'published' as const,
  defaultDimsCm: { w: 30, h: 12, d: 24 },
  tags: ['消耗品'],
  credit: 'GUIWEI',
  license: null,
  previewConfirmedAt: null,
  publishedAt: '2026-11-08T09:00:00Z',
  coverUrl: '/api/v1/media/fil_cover/content',
  updatedAt: '2026-11-08T09:00:00Z',
};

/** 合法通知样例。 */
export const notificationSample = {
  id: 'notif-1',
  kind: 'low_stock' as const,
  title: '抽纸快用完了',
  body: '剩余 2 包',
  state: 'unread' as const,
  target: { type: 'item', id: 'item-1' },
  createdAt: '2026-11-08T09:00:00Z',
  readAt: null,
};

/** 合法任务样例。 */
export const jobSample = {
  id: 'job-1',
  type: 'model.generate' as const,
  status: 'running' as const,
  stage: 'rendering',
  progress: 72,
  message: '渲染 4 视角',
  runId: null,
  waitingHuman: false,
  runStatus: null,
  waitingReason: null,
  result: null,
  error: null,
  attempts: 1,
  maxAttempts: 3,
  cancelRequestedAt: null,
  createdAt: '2026-11-08T09:00:00Z',
  updatedAt: '2026-11-08T09:01:00Z',
  finishedAt: null,
};
