/**
 * 标签码 DTO 结构测试（契约形状）。
 *
 * 覆盖：发码/解析/转移/退役请求的严格校验、resolve 判别联合、实体口径行可空码、
 * 汇总分桶结构、分页形状（hasMore/total 可选）。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.19。
 */
import { describe, expect, it } from 'vitest';

import {
  CodeResolveResponse,
  CodesQuery,
  CodesSummaryView,
  IssueCodeRequest,
  LabelEntityListResponse,
  LabelEntityView,
  ResolveCodeRequest,
  RetireCodeRequest,
  TransferCodeRequest,
} from './codes.js';
import { CreateLabelPrintRequest } from './labels.js';

const ID = '018f0e4a-7b2c-7d10-9a11-2b3c4d5e6f70';
const ID2 = '018f0e4a-7b2c-7d10-9a11-2b3c4d5e6f71';
const CODE = 'GW-0123-1000123-0';

describe('码请求 schema', () => {
  it('发码请求严格校验未知字段', () => {
    expect(IssueCodeRequest.safeParse({ entityType: 'item', entityId: ID }).success).toBe(true);
    expect(IssueCodeRequest.safeParse({ entityType: 'cabinet', entityId: ID }).success).toBe(false);
    expect(IssueCodeRequest.safeParse({ entityType: 'item', entityId: ID, force: true }).success).toBe(false);
  });

  it('resolve 请求 raw/code 二选一', () => {
    expect(ResolveCodeRequest.safeParse({ raw: `https://ab.invalid/s/${CODE}` }).success).toBe(true);
    expect(ResolveCodeRequest.safeParse({ code: CODE }).success).toBe(true);
    expect(ResolveCodeRequest.safeParse({ raw: 'x', code: CODE }).success).toBe(false);
    expect(ResolveCodeRequest.safeParse({}).success).toBe(false);
  });

  it('转移/退役请求体', () => {
    expect(TransferCodeRequest.safeParse({ entityType: 'container', entityId: ID }).success).toBe(true);
    expect(TransferCodeRequest.safeParse({ entityType: 'container', entityId: ID, force: true }).success).toBe(false);
    expect(RetireCodeRequest.safeParse({ reason: 'label_lost' }).success).toBe(true);
    expect(RetireCodeRequest.safeParse({ reason: 'replaced_by_transfer' }).success).toBe(false);
    expect(RetireCodeRequest.safeParse({ reason: 'entity_purged' }).success).toBe(false);
  });
});

describe('码响应 schema', () => {
  it('resolve 四种 kind 可解析', () => {
    const samples = [
      { kind: 'unknown' },
      { kind: 'retired', code: CODE, codeId: ID, retiredAt: null, retiredReason: 'manual' },
      {
        kind: 'target_deleted',
        code: CODE,
        codeId: ID,
        entityType: 'item',
        entityId: ID2,
        restoreAvailable: true,
      },
      {
        kind: 'hit',
        code: CODE,
        codeId: ID,
        entityType: 'item',
        item: {
          id: ID2,
          name: '示例物品',
          photoFileId: null,
          categoryPath: null,
          status: 'stored',
          quantity: 1,
          unit: '件',
        },
        location: {
          path: '书房 · 抽屉柜 · 左区',
          roomName: '书房',
          cabinetId: null,
          cabinetName: null,
          cellKey: null,
          containerId: null,
        },
      },
    ] as const;
    for (const sample of samples) {
      expect(CodeResolveResponse.safeParse(sample).success, sample.kind).toBe(true);
    }
  });

  it('实体口径行允许 code 为 null（无码实体），列表返回 hasMore', () => {
    const row = {
      entityType: 'container',
      entityId: ID,
      entityName: '示例收纳盒',
      locationShort: null,
      code: null,
      printState: 'noCode',
      contentUpdated: false,
      printSummary: { exportCount: 0, lastExportedAt: null, stuckAt: null },
      entityCreatedAt: '2026-11-28T09:00:00Z',
      entityDeleted: false,
    };
    expect(LabelEntityView.safeParse(row).success).toBe(true);
    const parsed = LabelEntityListResponse.safeParse({ items: [row], nextCursor: null, hasMore: false });
    expect(parsed.success).toBe(true);
  });

  it('汇总视图实体与码双口径', () => {
    const bucket = { noCode: 1, unprinted: 2, exported: 3, stuck: 4, retired: 5 };
    const view = {
      scope: {},
      total: 15,
      entities: bucket,
      contentUpdated: 2,
      codes: { active: 9, retired: 6 },
      byType: {
        item: { ...bucket, total: 10, contentUpdated: 1 },
        container: { ...bucket, total: 5, contentUpdated: 1 },
      },
      generatedAt: '2026-11-28T09:00:00Z',
    };
    expect(CodesSummaryView.safeParse(view).success).toBe(true);
  });

  it('列表查询：entityId 必须与 entityType 同传，printState 六值', () => {
    expect(CodesQuery.safeParse({ entityId: ID }).success).toBe(false);
    expect(CodesQuery.safeParse({ entityType: 'item', entityId: ID }).success).toBe(true);
    expect(CodesQuery.safeParse({ printState: 'contentUpdated' }).success).toBe(true);
    expect(CodesQuery.safeParse({ printState: 'printed' }).success).toBe(false);
  });

  it('写记录请求 items 与 codeIds 互斥、stuck 禁止 variant', () => {
    const renderKey = 'a'.repeat(64);
    expect(
      CreateLabelPrintRequest.safeParse({
        action: 'exported',
        variant: 'png_1x',
        items: [{ codeId: ID, renderKey }],
      }).success,
    ).toBe(true);
    expect(
      CreateLabelPrintRequest.safeParse({
        action: 'shared',
        variant: 'batch_pdf',
        codeIds: [ID],
        renderKey,
      }).success,
    ).toBe(true);
    expect(
      CreateLabelPrintRequest.safeParse({
        action: 'stuck',
        items: [{ codeId: ID }],
      }).success,
    ).toBe(true);
    expect(
      CreateLabelPrintRequest.safeParse({ action: 'stuck', variant: 'png_2x', items: [{ codeId: ID }] }).success,
    ).toBe(false);
  });
});
