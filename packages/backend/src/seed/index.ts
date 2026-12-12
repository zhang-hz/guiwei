import type { Pool } from 'pg';

import { ADVISORY_LOCK_NAMESPACES, withSessionAdvisoryLock } from '../db/advisory-lock.js';
import { withPoolClient } from '../db/pool.js';
import { assertMigrationsCurrent } from '../migrations/runner.js';
import {
  readSystemCategorySeeds,
  seedSystemCatalogProducts,
  seedSystemCategories,
} from './system-data.js';

/**
 * 种子数据框架与档位注册表。
 *
 * 职责：按 `docs/architecture/implementation/backend.md` §10.3 提供五档种子骨架与幂等写入入口。
 * 种子只写**系统级数据**（`family_id IS NULL`），不写家庭业务数据；生产环境禁止导入演示家庭。
 *
 * 档位语义：
 * - `empty`：不写任何数据（空库/测试重置基线，命令成功返回）；
 * - `minimal`：系统基础数据（系统分类、系统占位模型等）；内容为空的子集合法地跳过；
 * - `demo` / `edge` / `stress`：演示家庭、边界数据与压力数据，由内容生产阶段提供数据集后接入；
 *   未注册数据源时命令显式失败，避免「看起来成功但没有数据」的假成功。
 *
 * 幂等与并发：整个种子写入持有 `guiwei:seed:system` 会话级 advisory lock；贡献者以稳定 ID/唯一键
 * 执行 upsert，重复执行不产生重复数据。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §10.3、§10.4。
 */

/** 种子档位（顺序即对外命令的展示顺序）。 */
export const SEED_LEVELS = ['empty', 'minimal', 'demo', 'edge', 'stress'] as const;

/** 种子档位类型。 */
export type SeedLevel = (typeof SEED_LEVELS)[number];

/** 种子运行选项。 */
export interface SeedRunOptions {
  /** 目标档位。 */
  readonly level: SeedLevel;
  /** 是否启用 embedding 条件迁移（与迁移状态校验保持一致）。 */
  readonly embeddingEnabled?: boolean;
  /** 进度输出（CLI 注入；缺省静默）。 */
  readonly onProgress?: (message: string) => void;
}

/** 单个种子贡献者的执行结果。 */
export interface SeedContributionResult {
  /** 贡献者标识（如 `system.categories`）。 */
  readonly id: string;
  /** 实际新写入的行数。 */
  readonly inserted: number;
  /** 跳过原因（数据源为空等）；有值表示未写入。 */
  readonly skippedReason: string | undefined;
}

/** 种子运行结果。 */
export interface SeedRunResult {
  /** 实际执行的档位。 */
  readonly level: SeedLevel;
  /** 各贡献者结果。 */
  readonly contributions: readonly SeedContributionResult[];
  /** 总写入行数。 */
  readonly totalInserted: number;
}

/** 种子错误：档位未定义、迁移未就绪或写入失败。 */
export class SeedError extends Error {
  /**
   * @param message 错误说明（不含凭据）。
   * @param cause 底层错误。
   */
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'SeedError';
  }
}

/** 档位 → 已注册贡献者标识；内容生产阶段在此登记新数据源。 */
const LEVEL_CONTRIBUTORS: Readonly<Record<SeedLevel, readonly string[]>> = Object.freeze({
  empty: [],
  minimal: ['system.categories', 'system.catalog-products'],
  demo: [],
  edge: [],
  stress: [],
});

/**
 * 执行种子档位。
 *
 * @param pool 连接池。
 * @param options 档位、embedding 开关与进度回调。
 * @returns 各贡献者结果与总写入数。
 * @throws {@link SeedError} 档位未定义数据源、迁移未就绪或写入失败时抛出。
 */
export async function runSeed(pool: Pool, options: SeedRunOptions): Promise<SeedRunResult> {
  const onProgress = options.onProgress;
  const contributorIds = LEVEL_CONTRIBUTORS[options.level];
  if (contributorIds.length === 0 && options.level !== 'empty') {
    throw new SeedError(
      `种子档位「${options.level}」未定义数据集；` +
        '演示/边界/压力数据由内容生产阶段提供后接入，本命令显式失败以避免假成功。',
    );
  }

  try {
    await assertMigrationsCurrent(pool, { embeddingEnabled: options.embeddingEnabled ?? false });
  } catch (error) {
    throw new SeedError(
      `数据库迁移未就绪，拒绝写入种子：${error instanceof Error ? error.message : String(error)}`,
      error,
    );
  }

  return withPoolClient(pool, (client) =>
    withSessionAdvisoryLock(client, ADVISORY_LOCK_NAMESPACES.seedSystem, async () => {
      const contributions: SeedContributionResult[] = [];

      for (const contributorId of contributorIds) {
        onProgress?.(`执行种子贡献者 ${contributorId} …`);
        if (contributorId === 'system.categories') {
          const categories = await readSystemCategorySeeds();
          if (categories.length === 0) {
            contributions.push({
              id: contributorId,
              inserted: 0,
              skippedReason: '系统分类种子文件为空（内容生产阶段维护）',
            });
            continue;
          }
          const inserted = await seedSystemCategories({ query: client.query.bind(client) }, categories);
          contributions.push({ id: contributorId, inserted, skippedReason: undefined });
          onProgress?.(`系统分类：写入 ${inserted} 行`);
          continue;
        }

        if (contributorId === 'system.catalog-products') {
          const inserted = await seedSystemCatalogProducts({ query: client.query.bind(client) });
          contributions.push({ id: contributorId, inserted, skippedReason: undefined });
          onProgress?.(`系统商品目录：写入 ${inserted} 行`);
          continue;
        }

        throw new SeedError(`未注册的种子贡献者：${contributorId}`);
      }

      return {
        level: options.level,
        contributions,
        totalInserted: contributions.reduce((total, contribution) => total + contribution.inserted, 0),
      };
    }),
  );
}
