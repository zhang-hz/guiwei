/**
 * 家庭与角色测试夹具。
 *
 * 用途：为权限、跨家庭隔离（IDOR）、共享可见性等测试提供稳定、互不冲突的身份数据；
 * 双家庭夹具专门服务于「攻击者家庭 A 的成员猜测家庭 B 的资源 id」这类越权用例。
 *
 * 边界：
 * - 这里只提供测试数据的形状与稳定 ID，不复制角色权限矩阵。角色定义与权限规则以
 *   `packages/shared` 契约为唯一权威，契约落地后应把本文件的本地类型替换为契约类型；
 * - ID 使用合法 UUID 形态且固定不变，便于后续写入真实表、固定快照与跨测试引用；
 * - 夹具不包含真实家庭隐私数据。
 */

/** 角色取值与计划中的家庭角色一致；顺序用于断言覆盖完整。 */
export const FAMILY_ROLES = ['owner', 'admin', 'editor', 'viewer'] as const;

/** 家庭角色联合类型。 */
export type FamilyRole = (typeof FAMILY_ROLES)[number];

/**
 * 夹具中的 UUID 前缀式生成规则：版本位与变体位固定，保证落在 PostgreSQL uuid 可接受范围。
 * 用不同前缀区分「家庭 / 用户」，用尾部编号区分角色实例，便于日志排查。
 */
function fixtureUuid(category: 'family' | 'member', index: number): string {
  const prefix = category === 'family' ? 'fa' : 'fc';
  return `${prefix}000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
}

/** 固定创建时间：让快照与断言不随运行时间变化。 */
const FIXTURE_CREATED_AT = '2026-01-01T00:00:00.000Z';

/** 家庭夹具。 */
export interface FamilyFixture {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly createdAt: string;
}

/** 家庭成员夹具。 */
export interface MemberFixture {
  readonly id: string;
  readonly familyId: string;
  readonly displayName: string;
  readonly role: FamilyRole;
  readonly createdAt: string;
}

/** 双家庭身份夹具集合；两个家庭拥有结构相同但 ID 不同的成员，便于交叉越权断言。 */
export interface IdentityFixtureSet {
  readonly families: {
    readonly alpha: FamilyFixture;
    readonly beta: FamilyFixture;
  };
  readonly members: {
    readonly alpha: Readonly<Record<FamilyRole, MemberFixture>>;
    readonly beta: Readonly<Record<FamilyRole, MemberFixture>>;
  };
  /** 按家庭 ID 返回该家庭全部成员；用于断言可见性与成员归属。 */
  membersOf(familyId: string): MemberFixture[];
  /** 返回一对「攻击者家庭 / 受害者家庭」成员，供跨家庭 IDOR 测试使用。 */
  crossFamilyPair(): {
    readonly attacker: MemberFixture;
    readonly attackerFamily: FamilyFixture;
    readonly victim: MemberFixture;
    readonly victimFamily: FamilyFixture;
  };
}

function buildFamily(index: number, name: string, slug: string): FamilyFixture {
  return { id: fixtureUuid('family', index), name, slug, createdAt: FIXTURE_CREATED_AT };
}

function buildMembers(family: FamilyFixture, baseIndex: number): Record<FamilyRole, MemberFixture> {
  const members = {} as Record<FamilyRole, MemberFixture>;
  FAMILY_ROLES.forEach((role, roleIndex) => {
    members[role] = {
      id: fixtureUuid('member', baseIndex + roleIndex),
      familyId: family.id,
      displayName: `${family.name}·${role}`,
      role,
      createdAt: FIXTURE_CREATED_AT,
    };
  });
  return members;
}

/**
 * 创建双家庭身份夹具：alpha 与 beta 两个家庭各有全部四种角色。
 * 每次调用返回结构相同、内容不可变的新对象，避免测试间共享可变状态。
 */
export function createIdentityFixtureSet(): IdentityFixtureSet {
  const familyAlpha = buildFamily(1, '夹具家庭甲', 'fixture-alpha');
  const familyBeta = buildFamily(2, '夹具家庭乙', 'fixture-beta');
  const membersAlpha = buildMembers(familyAlpha, 0x100);
  const membersBeta = buildMembers(familyBeta, 0x200);

  const allMembers = [...Object.values(membersAlpha), ...Object.values(membersBeta)];

  return {
    families: { alpha: familyAlpha, beta: familyBeta },
    members: { alpha: membersAlpha, beta: membersBeta },
    membersOf(familyId: string) {
      return allMembers.filter((member) => member.familyId === familyId);
    },
    crossFamilyPair() {
      return {
        attacker: membersAlpha.editor,
        attackerFamily: familyAlpha,
        victim: membersBeta.viewer,
        victimFamily: familyBeta,
      };
    },
  };
}
