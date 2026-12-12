/**
 * 种子数据导入接口占位。
 *
 * 背景：五档种子（minimal / demo / edge / stress / empty）由后端种子命令生成，
 * 集成测试需要以「指定家庭 + 固定随机种子」的方式导入可重复的数据。后端种子能力尚未实现，
 * 本文件先固定调用契约与稳定性规则，待种子命令就绪后仅替换实现，不改测试调用方。
 *
 * 约束：
 * - 种子必须使用固定随机种子与稳定 ID，保证同一档位多次导入结果一致；
 * - 测试不保存真实家庭隐私数据，图片类素材使用生成色块。
 */

/** 计划中的五档种子；名称与实现计划 §7.4 一致。 */
export const SEED_NAMES = ['minimal', 'demo', 'edge', 'stress', 'empty'] as const;

/** 种子档位。 */
export type SeedName = (typeof SEED_NAMES)[number];

/** 单次种子导入请求。 */
export interface SeedImportRequest {
  readonly name: SeedName;
  /** 目标家庭 ID；种子数据只写入该家庭，避免跨家庭串数据。 */
  readonly familyId: string;
  /** 随机种子；缺省由 deriveRandomSeed(name) 派生，保证可复现。 */
  readonly randomSeed?: number;
}

/** 种子导入结果；字段在实现接入时可按需扩展，但测试只依赖这些最小信息。 */
export interface SeedImportResult {
  readonly name: SeedName;
  readonly familyId: string;
  readonly randomSeed: number;
  /** 导入的记录数统计，键为领域实体名（如 items、cabinets）。 */
  readonly recordCounts: Readonly<Record<string, number>>;
}

/** 种子导入器契约；接入后端实现后由此接口驱动。 */
export interface SeedImporter {
  importSeed(request: SeedImportRequest): Promise<SeedImportResult>;
}

/** 种子能力尚未接入时的显式错误，避免测试静默跳过种子相关断言。 */
export class SeedNotAvailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedNotAvailableError';
  }
}

/**
 * 由档位名派生稳定的 32 位随机种子（FNV-1a）。
 * 纯函数、跨进程稳定，用于种子生成与属性测试的初始随机源。
 */
export function deriveRandomSeed(name: SeedName): number {
  let hash = 0x811c9dc5;
  for (const character of name) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * 读取种子夹具；后端种子命令就绪前显式抛错，提示依赖与接入方式，绝不返回空数据冒充成功。
 */
export function loadSeedFixture(name: SeedName): never {
  if (!SEED_NAMES.includes(name)) {
    throw new SeedNotAvailableError(`未知种子档位：${name}`);
  }
  throw new SeedNotAvailableError(
    `种子档位「${name}」的导入器尚未接入：等后端种子命令就绪后，在 tests/fixtures/seeds.ts 中实现 SeedImporter，` +
      '测试调用方无需改动。当前不得用空数据替代，以免种子相关断言静默失效。',
  );
}
