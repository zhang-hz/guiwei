/**
 * 家庭域契约测试（data-and-api §7.2、§5.1）。
 *
 * 覆盖：家庭设置默认值与深合并语义、成员/邀请/偏好/导出字段对照与边界；
 * 邀请列表查询（默认待处理、limit 上限、strict）与摘要响应字段。
 * 权威：`docs/architecture/implementation/data-and-api.md` §5.1、§7.2；不变量 CT-17（设置兼容迁移）。
 */
import { describe, expect, it } from 'vitest';

import {
  CreateFamilyRequest,
  CreateInvitationRequest,
  ExportFamilyRequest,
  ExportJobResponse,
  FamilyResponse,
  FamilySettings,
  FamilySettingsPartial,
  Invitation,
  InvitationCreatedResponse,
  InvitationListQuery,
  InvitationListResponse,
  Member,
  MemberIdParams,
  PatchFamilyRequest,
  PatchMemberRequest,
  PatchPreferencesRequest,
  PreferencesResponse,
  OwnershipTransferRequest,
  TransferOwnerRequest,
} from './family.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

/** 合法家庭成员样例。 */
const memberSample = {
  id: 'member-1',
  userId: 'user-1',
  displayName: '顾明',
  nickname: null,
  role: 'owner' as const,
  aiEnabled: true,
  isSelf: true,
  joinedAt: '2026-11-08T09:00:00Z',
  initial: '顾',
  color: '#c9a27e',
};

/** 合法家庭设置（完整输出）。 */
const settingsSample = FamilySettings.parse({});

describe('家庭设置', () => {
  it('缺省键按 schema 默认值补齐（CT-17）', () => {
    expect(settingsSample).toEqual({
      timezone: 'Asia/Shanghai',
      capacity: { defaultProfile: 'shelf', points: {} },
      ai: { enabled: true },
      catalog: { enabled: true },
      inventory: {
        lowRatio: 0.25,
        expiringWarnDays: 30,
        expiredLotPolicy: 'warn',
        lotsEnabledByDefault: false,
      },
      notifications: {
        lowStock: true,
        expiring: true,
        inbox: true,
        borrowDue: true,
        dismissQuietDays: 7,
        quietHours: null,
      },
      appearance: { mood: 'porcelain', glass: 'full', reduceMotion: false },
      model: { allowFamilyGeneration: true },
    });
  });

  it('部分更新形状不套用默认值（深合并语义）', () => {
    expect(FamilySettingsPartial.parse({})).toEqual({});
    expect(FamilySettingsPartial.parse({ notifications: { lowStock: false } })).toEqual({
      notifications: { lowStock: false },
    });
    expectRejects(FamilySettingsPartial, [{ notifications: { lowStock: 'no' } }]);
  });

  it('设置枚举与数值边界', () => {
    expectRejects(FamilySettings, [
      { inventory: { lowRatio: 1.5 } },
      { inventory: { expiringWarnDays: -1 } },
      { appearance: { glass: 'none' } },
    ]);
    // 0 是合法值：表示不启用临期提醒。
    expect(
      FamilySettings.parse({
        inventory: {
          lowRatio: 0.25,
          expiringWarnDays: 0,
          expiredLotPolicy: 'warn',
          lotsEnabledByDefault: false,
        },
      }).inventory.expiringWarnDays,
    ).toBe(0);
  });
});

describe('家庭域字段对照', () => {
  it('请求/响应字段与文档一致', () => {
    expectShapeKeys(FamilySettings, [
      'timezone',
      'capacity',
      'ai',
      'catalog',
      'inventory',
      'notifications',
      'appearance',
      'model',
    ]);
    expectShapeKeys(CreateFamilyRequest, ['name', 'timezone']);
    expectShapeKeys(FamilyResponse, ['family']);
    expectShapeKeys(PatchFamilyRequest, ['name', 'timezone', 'settings']);
    expectShapeKeys(Member, [
      'id',
      'userId',
      'displayName',
      'nickname',
      'role',
      'aiEnabled',
      'isSelf',
      'joinedAt',
      'initial',
      'color',
    ]);
    expectShapeKeys(PatchMemberRequest, ['role', 'aiEnabled', 'nickname']);
    expectShapeKeys(CreateInvitationRequest, ['role', 'ttlDays', 'maxUses']);
    expectShapeKeys(Invitation, [
      'id',
      'role',
      'tokenPrefix',
      'expiresAt',
      'maxUses',
      'usedCount',
      'revokedAt',
      'createdAt',
    ]);
    expectShapeKeys(InvitationCreatedResponse, ['invitation', 'token']);
    expectShapeKeys(ExportFamilyRequest, ['format', 'includePhotos']);
    expectShapeKeys(ExportJobResponse, [
      'taskJobId',
      'exportJobId',
      'format',
      'status',
      'progress',
      'stage',
      'downloadUrl',
      'expiresAt',
      'rowCount',
      'error',
    ]);
    expectShapeKeys(PreferencesResponse, ['preferences']);
    expectShapeKeys(PatchPreferencesRequest, ['recentSearches', 'notificationPrefs']);
    expectShapeKeys(MemberIdParams, ['id']);
  });
});

describe('家庭域样例与边界', () => {
  it('家庭响应可解析（settings 完整）', () => {
    parseSample(FamilyResponse, {
      family: {
        id: 'fam-1',
        name: '顾家',
        timezone: 'Asia/Shanghai',
        version: 1,
        status: 'active',
        deletionScheduledAt: null,
        settings: settingsSample,
        memberCount: 2,
        createdAt: '2026-11-08T09:00:00Z',
      },
    });
  });

  it('成员、邀请与导出样例', () => {
    parseSample(Member, memberSample);
    expectRejects(Member, [{ ...memberSample, role: 'child' }]);
    parseSample(Invitation, {
      id: 'inv-1',
      role: 'viewer',
      tokenPrefix: 'abc123',
      expiresAt: '2026-11-15T09:00:00Z',
      maxUses: 1,
      usedCount: 0,
      revokedAt: null,
      createdAt: '2026-11-08T09:00:00Z',
    });
    parseSample(ExportJobResponse, {
      taskJobId: 'job-1',
      exportJobId: 'export-1',
      format: 'json_zip',
      status: 'ready',
      progress: 100,
      stage: 'done',
      downloadUrl: '/api/v1/family/export/export-1/download',
      expiresAt: '2026-11-15T09:00:00Z',
      rowCount: 42,
      error: null,
    });
  });

  it('创建邀请默认 ttlDays=7、maxUses=1；导出默认 json_zip + 含照片', () => {
    expect(CreateInvitationRequest.parse({ role: 'editor' })).toEqual({
      role: 'editor',
      ttlDays: 7,
      maxUses: 1,
    });
    expect(ExportFamilyRequest.parse({})).toEqual({ format: 'json_zip', includePhotos: true });
    expectRejects(CreateInvitationRequest, [{ role: 'owner' }, { role: 'editor', ttlDays: 31 }]);
  });

  it('偏好与成员修改边界', () => {
    parseSample(PreferencesResponse, {
      preferences: { recentSearches: ['抽纸'], notificationPrefs: { mutedKinds: ['low_stock'] } },
    });
    expectRejects(PatchPreferencesRequest, [{ recentSearches: Array(21).fill('x') }]);
    parseSample(PatchMemberRequest, { role: 'viewer', aiEnabled: false, nickname: null });
    expectRejects(PatchMemberRequest, [{ role: 'owner' }, { nickname: 'x'.repeat(41) }]);
  });
});

describe('家庭管理端点（P0）', () => {
  it('所有权转移请求：targetMemberId 必填；旧成员字段为兼容别名', () => {
    parseSample(OwnershipTransferRequest, { targetMemberId: 'member-2' });
    expectRejects(OwnershipTransferRequest, [{}, { memberId: 'member-2' }]);
    parseSample(TransferOwnerRequest, { memberId: 'member-2' });
  });
});

describe('邀请列表生命周期契约', () => {
  it('InvitationListQuery：默认 status=pending、limit=50；接受 all 与 1–100', () => {
    expect(InvitationListQuery.parse({})).toEqual({ status: 'pending', limit: 50 });
    expect(InvitationListQuery.parse({ status: 'all', limit: '100' })).toEqual({
      status: 'all',
      limit: 100,
    });
    expect(InvitationListQuery.parse({ limit: 1 })).toEqual({ status: 'pending', limit: 1 });
  });

  it('InvitationListQuery：非法 status/limit/未知参数拒绝（不静默回落）', () => {
    for (const input of [
      { status: 'terminal' },
      { limit: 0 },
      { limit: 101 },
      { limit: 1.5 },
      { unknown: '1' },
    ]) {
      expect(InvitationListQuery.safeParse(input).success).toBe(false);
    }
  });

  it('InvitationListResponse：必须携带 total/pendingCount/hasMore 摘要字段', () => {
    const parsed = InvitationListResponse.parse({
      items: [],
      total: 3,
      pendingCount: 1,
      hasMore: false,
    });
    expect(parsed).toEqual({ items: [], total: 3, pendingCount: 1, hasMore: false });
    // 缺少摘要字段的旧响应不可再解析（避免前端回落到 items.length 当计数）。
    expect(InvitationListResponse.safeParse({ items: [] }).success).toBe(false);
  });
});
