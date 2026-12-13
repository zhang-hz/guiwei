/**
 * Clay 模型工作区持久化：`model_workspaces` 的状态、版本栅栏与候选 revision 指针。
 *
 * 职责：为生成/继续/检查/确认/取消提供唯一的工作区行读写；与 `runs.checkpoint` 在同一事务内
 * 推进 `workspace_version`，保证 API 守卫看到的版本与 Worker 保存的内容身份一致。
 *
 * 边界：不保存 Source/IR 正文（正文只在 `runs.checkpoint.workspace`，终态清理时擦除）；
 * 不写物品绑定、revision、评价证据或目录；不执行状态机判定（由模型域服务/命令守卫负责）。
 *
 * 依赖方向：只依赖数据库执行器与 authoring 的目标快照类型；不依赖 HTTP/Worker/Provider。
 *
 * 权威设计：`docs/architecture/implementation/model-harness.md` §2/§3.2/§6、
 * `docs/architecture/implementation/data-and-api.md` §4.6/§7。
 */
import type { SqlExecutor } from '../../db/query.js';
import type { ClayTargetSnapshot } from './authoring/ports.js';
import type { ClayRunCheckpoint } from './authoring/run-types.js';
import type { ClayWorkspaceStatus } from './run-commands.js';
import type { ClayScope } from './types.js';

/**
 * 工作区行（数据库列；正文在 Run 检查点）。
 *
 * @remarks `scope='system'` 的行没有家庭与物品（`family_id=null`、`item_id=null`）；
 * 家庭行保持 0021 的「一物品一活动工作区」语义。
 * @internal
 */
export interface ClayWorkspaceRow {
  /** 主键。 */
  readonly id: string;
  /** 作用域（system=系统库生成，family=家庭生成）。 */
  readonly scope: ClayScope;
  /** 家庭 id；系统工作区为 null。 */
  readonly family_id: string | null;
  /** 生产 Run id（唯一）。 */
  readonly run_id: string;
  /** 物品 id（可空）。 */
  readonly item_id: string | null;
  /** 模型 id（可空）。 */
  readonly model_id: string | null;
  /** 目标快照。 */
  readonly target_snapshot: unknown;
  /** 工作状态。 */
  readonly status: ClayWorkspaceStatus;
  /** Source 哈希（bytea）。 */
  readonly source_hash: Buffer | null;
  /** IR 哈希（bytea）。 */
  readonly ir_hash: Buffer | null;
  /** 候选 revision（drafting 后回填）。 */
  readonly revision: number | null;
  /** 评价分数（0–1；可空）。 */
  readonly score: string | null;
  /** 停止原因/等待补充说明。 */
  readonly stop_reason: string | null;
  /** 工作内容版本。 */
  readonly workspace_version: number;
  /** 创建时间。 */
  readonly created_at: Date;
  /** 更新时间。 */
  readonly updated_at: Date;
}

/** @internal */
export interface CreateClayWorkspaceInput {
  /** 主键（缺省由调用方生成）。 */
  readonly id: string;
  /** 家庭 id；系统库生成为 null（由作用域推导 `scope='system'`）。 */
  readonly familyId: string | null;
  /** 生产 Run id。 */
  readonly runId: string;
  /** 绑定物品 id（系统工作区必须为 null）。 */
  readonly itemId: string | null;
  /** 模型 id（可空）。 */
  readonly modelId: string | null;
  /** 目标快照。 */
  readonly target: ClayTargetSnapshot;
  /** 初始 Source 哈希（空 Source，可空）。 */
  readonly sourceHash: string | null;
}

/**
 * 检查点镜像输入。
 * @internal
 */
export interface WorkspaceCheckpointInput {
  /** 生产 Run id。 */
  readonly runId: string;
  /** 检查点（stage/workspaceVersion/sourceHash/irHash/evaluation 等）。 */
  readonly checkpoint: ClayRunCheckpoint;
  /** 本阶段对应的展示状态；缺省沿用当前状态。 */
  readonly status?: ClayWorkspaceStatus;
}

/**
 * 创建空工作区行（`generating`；工作内容版本从 0 开始，与空工作区快照一致）。
 *
 * @param executor 事务执行器。
 * @param input 家庭/Run/目标模型与目标快照。
 * @returns 无返回值；`run_id` 冲突时由调用方决定回滚（幂等重放不应再次创建）。
 * @throws {Error} 系统作用域携带物品 id 时抛出（作用域不变量，避免家庭物品被系统工作区引用）。
 * @internal
 */
export async function insertClayWorkspace(
  executor: SqlExecutor,
  input: CreateClayWorkspaceInput,
): Promise<void> {
  const scope: ClayScope = input.familyId === null ? 'system' : 'family';
  if (scope === 'system' && input.itemId !== null) {
    throw new Error('系统工作区不允许绑定物品');
  }
  await executor.query(
    `INSERT INTO model_workspaces
       (id, scope, family_id, run_id, item_id, model_id, target_snapshot, status,
        source_hash, workspace_version)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'generating', $8, 0)
     ON CONFLICT (run_id) DO NOTHING`,
    [
      input.id,
      scope,
      input.familyId,
      input.runId,
      input.itemId,
      input.modelId,
      JSON.stringify(input.target),
      input.sourceHash === null ? null : Buffer.from(input.sourceHash, 'hex'),
    ],
  );
}

/**
 * 按 Run 读取工作区行。
 *
 * @param executor 事务/池执行器。
 * @param runId 生产 Run id。
 * @returns 工作区行；不存在时 null。
 * @internal
 */
export async function selectClayWorkspaceByRunId(
  executor: SqlExecutor,
  runId: string,
): Promise<ClayWorkspaceRow | null> {
  const result = await executor.query<ClayWorkspaceRow>(
    'SELECT * FROM model_workspaces WHERE run_id = $1',
    [runId],
  );
  return result.rows[0] ?? null;
}

/**
 * 按 Run 读取工作区行并加行锁（命令/确认事务使用）。
 *
 * @param tx 事务执行器。
 * @param runId 生产 Run id。
 * @returns 工作区行；不存在时 null。
 * @internal
 */
export async function selectClayWorkspaceForUpdate(
  tx: SqlExecutor,
  runId: string,
): Promise<ClayWorkspaceRow | null> {
  const result = await tx.query<ClayWorkspaceRow>(
    'SELECT * FROM model_workspaces WHERE run_id = $1 FOR UPDATE',
    [runId],
  );
  return result.rows[0] ?? null;
}

/**
 * 用检查点镜像工作区版本、Source/IR 身份与候选 revision（同一事务）。
 *
 * @param executor 事务执行器。
 * @param input Run 与检查点。
 * @returns 更新后的工作区行；行不存在时 null（旧 Run/源码模式不创建）。
 * @internal
 */
export async function mirrorClayWorkspaceCheckpoint(
  executor: SqlExecutor,
  input: WorkspaceCheckpointInput,
): Promise<ClayWorkspaceRow | null> {
  const checkpoint = input.checkpoint;
  const sourceHash = checkpoint.sourceHash;
  const irHash = checkpoint.irHash;
  const result = await executor.query<ClayWorkspaceRow>(
    `UPDATE model_workspaces
        SET workspace_version = $2,
            source_hash = $3,
            ir_hash = $4,
            status = COALESCE($5, status),
            updated_at = now()
      WHERE run_id = $1
      RETURNING *`,
    [
      input.runId,
      checkpoint.workspaceVersion,
      Buffer.from(sourceHash, 'hex'),
      irHash === null ? null : Buffer.from(irHash, 'hex'),
      input.status ?? null,
    ],
  );
  return result.rows[0] ?? null;
}

/**
 * 更新工作区状态/版本/候选 revision/分数（命令事务）。
 *
 * @param tx 事务执行器。
 * @param runId 生产 Run id。
 * @param patch 待更新字段。
 * @returns 更新后的工作区行；行不存在时 null。
 * @internal
 */
export async function updateClayWorkspace(
  tx: SqlExecutor,
  runId: string,
  patch: {
    readonly status?: ClayWorkspaceStatus;
    readonly workspaceVersion?: number;
    readonly revision?: number | null;
    readonly score?: number | null;
    readonly stopReason?: string | null;
    readonly itemId?: string | null;
  },
): Promise<ClayWorkspaceRow | null> {
  const result = await tx.query<ClayWorkspaceRow>(
    `UPDATE model_workspaces
        SET status = COALESCE($2, status),
            workspace_version = COALESCE($3, workspace_version),
            revision = CASE WHEN $4::boolean THEN $5 ELSE revision END,
            score = CASE WHEN $6::boolean THEN $7 ELSE score END,
            stop_reason = CASE WHEN $8::boolean THEN $9 ELSE stop_reason END,
            item_id = CASE WHEN $10::boolean THEN $11 ELSE item_id END,
            updated_at = now()
      WHERE run_id = $1
      RETURNING *`,
    [
      runId,
      patch.status ?? null,
      patch.workspaceVersion ?? null,
      patch.revision !== undefined,
      patch.revision ?? null,
      patch.score !== undefined,
      patch.score ?? null,
      patch.stopReason !== undefined,
      patch.stopReason ?? null,
      patch.itemId !== undefined,
      patch.itemId ?? null,
    ],
  );
  return result.rows[0] ?? null;
}

/**
 * 删除工作区行（确认/终止清理；幂等）。
 *
 * @param tx 事务执行器。
 * @param runId 生产 Run id。
 * @returns 是否删除了行。
 * @internal
 */
export async function deleteClayWorkspace(tx: SqlExecutor, runId: string): Promise<boolean> {
  const result = await tx.query('DELETE FROM model_workspaces WHERE run_id = $1', [runId]);
  return (result.rowCount ?? 0) > 0;
}

/**
 * 读取工作区目标快照（类型由创建时写入保证；损坏时返回 null，调用方显式失败）。
 *
 * @param row 工作区行。
 * @returns 目标快照；无法解析时 null。
 * @internal
 */
export function readWorkspaceTarget(row: ClayWorkspaceRow): ClayTargetSnapshot | null {
  const value = row.target_snapshot;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const dims = record['dimsCm'];
  const refs = record['referenceFileIds'];
  if (
    typeof record['name'] !== 'string' ||
    typeof record['category'] !== 'string' ||
    typeof record['explicitRequirements'] !== 'string' ||
    typeof record['color'] !== 'string' ||
    !Array.isArray(dims) ||
    dims.length !== 3 ||
    dims.some((entry) => typeof entry !== 'number' || !Number.isFinite(entry)) ||
    !Array.isArray(refs)
  ) {
    return null;
  }
  return {
    name: record['name'],
    category: record['category'],
    explicitRequirements: record['explicitRequirements'],
    referenceFileIds: refs.filter((entry): entry is string => typeof entry === 'string'),
    dimsCm: [dims[0] as number, dims[1] as number, dims[2] as number],
    color: record['color'],
  };
}

/**
 * 把用户补充要求追加到工作区目标快照的显式要求（继续修订命令；不修改系统提示）。
 *
 * @param tx 事务执行器。
 * @param runId 生产 Run id。
 * @param requirement 用户补充要求（已校验非空）。
 * @returns 更新后的工作区行；行不存在时 null。
 * @internal
 */
export async function appendWorkspaceRequirement(
  tx: SqlExecutor,
  runId: string,
  requirement: string,
): Promise<ClayWorkspaceRow | null> {
  const result = await tx.query<ClayWorkspaceRow>(
    `UPDATE model_workspaces
        SET target_snapshot = jsonb_set(
              target_snapshot,
              '{explicitRequirements}',
              to_jsonb(
                btrim(
                  COALESCE(target_snapshot->>'explicitRequirements', '') ||
                  CASE WHEN COALESCE(target_snapshot->>'explicitRequirements', '') = '' THEN '' ELSE E'\n' END ||
                  $2
                )
              ),
              true
            ),
            updated_at = now()
      WHERE run_id = $1
      RETURNING *`,
    [runId, requirement],
  );
  return result.rows[0] ?? null;
}

/**
 * 把追加参考照片 id 合并进工作区目标快照（去重；保持已有顺序）。
 *
 * @param tx 事务执行器。
 * @param runId 生产 Run id。
 * @param fileIds 追加文件 id。
 * @returns 更新后的工作区行；行不存在时 null。
 * @internal
 */
export async function appendWorkspaceReferenceFiles(
  tx: SqlExecutor,
  runId: string,
  fileIds: readonly string[],
): Promise<ClayWorkspaceRow | null> {
  const result = await tx.query<ClayWorkspaceRow>(
    `UPDATE model_workspaces
        SET target_snapshot = jsonb_set(
              target_snapshot,
              '{referenceFileIds}',
              (
                SELECT COALESCE(jsonb_agg(DISTINCT value), '[]'::jsonb)
                  FROM jsonb_array_elements_text(
                    COALESCE(target_snapshot->'referenceFileIds', '[]'::jsonb) || $2::jsonb
                  ) AS value
              ),
              true
            ),
            updated_at = now()
      WHERE run_id = $1
      RETURNING *`,
    [runId, JSON.stringify([...fileIds])],
  );
  return result.rows[0] ?? null;
}

/**
 * 分批删除终态 Run 的工作区（终态残留收敛；G-02）。
 *
 * @remarks 正常路径由 Run 终态清理端口在同事务删除；本函数是启动恢复与 `ops.cleanup`
 * 的幂等安全网，用于收敛历史版本或端口未接线时遗留的工作区行。
 *
 * @param tx 事务执行器。
 * @param limit 单批上限。
 * @returns 实际删除行数。
 */
export async function deleteTerminalRunWorkspaces(tx: SqlExecutor, limit: number): Promise<number> {
  const result = await tx.query(
    `DELETE FROM model_workspaces
      WHERE run_id IN (
        SELECT w.run_id
          FROM model_workspaces w
          JOIN runs r ON r.id = w.run_id
         WHERE r.status IN ('done', 'failed', 'canceled')
         ORDER BY w.run_id
         LIMIT $1
      )`,
    [limit],
  );
  return result.rowCount ?? 0;
}
