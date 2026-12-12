/**
 * Clay 工作内容区：Run 内未确认 Source、派生编译、五视图身份与评价证据的内存实现。
 *
 * 职责：为 5 个工具与六阶段运行流程提供唯一工作内容真源；每次写入推进 `workspaceVersion`，
 * 以 Source/IR/图片身份作为栅栏，拒绝过期写入。真实持久化由 Host 注入实现（检查点携带快照）。
 *
 * 边界：不写 `clay_model_revisions`、不写物品绑定、不发布目录；`clear()` 只清理工作内容。
 * 依赖方向：`ports.ts` 的类型、node:crypto 与 `@guiwei/clay-compiler` 的纯规范化函数；
 * 不依赖数据库/HTTP。Source 身份必须与编译器共用 `normalizeSource`，禁止在本模块另定义口径。
 *
 * 关键不变量：工作 Source 始终是 `normalizeSource` 后的 canonical 文本，`sourceHash` 始终是
 * 该 canonical 文本的 SHA-256；提交、编译结果与检查点因此共享同一身份口径。
 *
 * 权威设计：`docs/architecture/implementation/model-harness.md` §3.2、§6.4。
 */
import { createHash } from 'node:crypto';

import { normalizeSource } from '@guiwei/clay-compiler';
import type { ClayHashHex } from '@guiwei/shared';

import { ClayAuthoringError } from './errors.js';
import type { ClayImageIdentity } from './ports.js';
import type {
  ClayWorkspacePort,
  ClayWorkspaceSnapshot,
  ClayWorkspaceSourceResult,
} from './run-types.js';

/** 空 Source 的 SHA-256（工作区初始身份）。 */
export const EMPTY_SOURCE_HASH = createHash('sha256').update('', 'utf8').digest('hex') as ClayHashHex;

/**
 * 计算源码哈希（canonical Source 文本的 SHA-256；与编译器 `sourceHash` 同一口径）。
 *
 * @param source 完整 Clay TSX 源码（可含 CRLF、行尾空白、首尾空行等非规范排版）。
 * @returns 规范化文本的 64 位小写十六进制哈希。
 */
export function hashSource(source: string): ClayHashHex {
  return createHash('sha256').update(normalizeSource(source), 'utf8').digest('hex') as ClayHashHex;
}

/**
 * 计算五视图身份摘要（视图、fileId、sha256、尺寸与渲染版本的 canonical 哈希）。
 *
 * @param identity 五视图身份（不含 `imageIdentityHash`）。
 * @returns 64 位小写十六进制哈希。
 */
export function computeImageIdentityHash(
  identity: Omit<ClayImageIdentity, 'imageIdentityHash'>,
): string {
  const canonical = {
    images: [...identity.images]
      .map((image) => ({
        view: image.view,
        fileId: image.fileId,
        sha256: image.sha256,
        width: image.width,
        height: image.height,
      }))
      .sort((left, right) => left.view.localeCompare(right.view)),
    rendererVersion: identity.rendererVersion,
    viewSetVersion: identity.viewSetVersion,
  };
  return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex');
}

/** 创建空工作区快照。 */
export function createEmptyWorkspaceSnapshot(): ClayWorkspaceSnapshot {
  return {
    workspaceVersion: 0,
    source: '',
    sourceHash: EMPTY_SOURCE_HASH,
    compiled: null,
    imageIdentity: null,
    evaluation: null,
    conclusion: null,
  };
}

/** 克隆快照（避免外部修改内部状态）。 */
function cloneSnapshot(snapshot: ClayWorkspaceSnapshot): ClayWorkspaceSnapshot {
  return {
    workspaceVersion: snapshot.workspaceVersion,
    source: snapshot.source,
    sourceHash: snapshot.sourceHash,
    compiled: snapshot.compiled,
    imageIdentity: snapshot.imageIdentity,
    evaluation: snapshot.evaluation,
    conclusion: snapshot.conclusion,
  };
}

/**
 * 把快照中的 Source 规范化为 canonical 身份（恢复旧检查点时的一次性迁移）。
 *
 * @param snapshot 已持久化的工作区快照（可能由旧版本以原始 Source 身份写入）。
 * @returns Source 与 `sourceHash` 均为 canonical 口径的新快照；其余派生字段不变。
 *
 * @remarks 派生字段的 `compiled.sourceHash` 本来就来自编译器（canonical），因此规范化后仍一致；
 * 旧快照若仍持有原始 `sourceHash`，恢复判定会按身份不匹配回退到 authoring，不会误复用旧阶段。
 */
function canonicalizeSnapshot(snapshot: ClayWorkspaceSnapshot): ClayWorkspaceSnapshot {
  const source = normalizeSource(snapshot.source);
  return { ...snapshot, source, sourceHash: hashSource(source) };
}

/**
 * 创建内存工作区。
 *
 * @param initial 恢复用快照；省略时从空 Source 开始。
 * @returns `ClayWorkspacePort` 实现（同一 Run 内串行使用；不做跨 Run 共享）。
 */
export function createMemoryWorkspace(initial?: ClayWorkspaceSnapshot): ClayWorkspacePort {
  let state = initial === undefined ? createEmptyWorkspaceSnapshot() : canonicalizeSnapshot(cloneSnapshot(initial));
  let cleared = false;

  /** 断言未清理（清理后任何读写都视为过期工作内容）。 */
  const assertActive = (): void => {
    if (cleared) {
      throw new ClayAuthoringError('source_conflict', '工作内容已清理，不能继续读写', { retryable: false });
    }
  };

  return {
    async read(): Promise<ClayWorkspaceSnapshot> {
      return cloneSnapshot(state);
    },

    async submitSource(input): Promise<ClayWorkspaceSourceResult> {
      assertActive();
      if (typeof input.source !== 'string') {
        throw new ClayAuthoringError('invalid_arguments', 'Source 必须是字符串', { retryable: false });
      }
      const source = normalizeSource(input.source);
      if (source.length === 0) {
        throw new ClayAuthoringError('invalid_arguments', 'Source 不能为空', { retryable: false });
      }
      if (input.expectedSourceHash !== state.sourceHash) {
        throw new ClayAuthoringError('source_conflict', 'Source 已被更新，请重新读取后再提交', {
          retryable: false,
          details: { expected: input.expectedSourceHash, actual: state.sourceHash },
        });
      }
      const sourceHash = hashSource(source);
      state = {
        workspaceVersion: state.workspaceVersion + 1,
        source,
        sourceHash,
        compiled: null,
        imageIdentity: null,
        evaluation: null,
        conclusion: null,
      };
      return { workspaceVersion: state.workspaceVersion, sourceHash };
    },

    async saveCompiled(input): Promise<number> {
      assertActive();
      // 双方都是 canonical 身份：编译器 sourceHash = sha256(normalizeSource(source))，
      // 工作区在 submit 时已规范化，因此真实冲突只会来自并发替换或编译了别的 Source。
      if (input.compiled.sourceHash !== state.sourceHash || input.expectedSourceHash !== state.sourceHash) {
        throw new ClayAuthoringError('source_conflict', '编译结果与当前 Source 不匹配（Source 已被替换或编译了其他版本）', {
          retryable: false,
          details: { sourceHash: state.sourceHash, compiled: input.compiled.sourceHash },
        });
      }
      state = {
        ...state,
        workspaceVersion: state.workspaceVersion + 1,
        compiled: input.compiled,
        imageIdentity: null,
        evaluation: null,
        conclusion: null,
      };
      return state.workspaceVersion;
    },

    async saveImageIdentity(input): Promise<number> {
      assertActive();
      const compiled = state.compiled;
      if (compiled === null || compiled.irHash !== input.irHash) {
        throw new ClayAuthoringError('render_identity_mismatch', '五视图与当前 IR 不匹配', {
          retryable: false,
          details: { irHash: input.irHash, current: compiled?.irHash ?? null },
        });
      }
      state = {
        ...state,
        workspaceVersion: state.workspaceVersion + 1,
        imageIdentity: input.imageIdentity,
        evaluation: null,
        conclusion: null,
      };
      return state.workspaceVersion;
    },

    async saveEvaluation(input): Promise<number> {
      assertActive();
      const compiled = state.compiled;
      const imageIdentity = state.imageIdentity;
      if (compiled === null || imageIdentity === null) {
        throw new ClayAuthoringError('compile_required', '评价前必须先完成编译与五视图渲染', {
          retryable: false,
        });
      }
      if (
        input.evidence.sourceHash !== state.sourceHash ||
        input.evidence.irHash !== compiled.irHash ||
        input.evidence.imageIdentity.imageIdentityHash !== imageIdentity.imageIdentityHash
      ) {
        throw new ClayAuthoringError('render_identity_mismatch', '评价证据与当前内容/图片身份不匹配', {
          retryable: false,
          details: {
            sourceHash: state.sourceHash,
            irHash: compiled.irHash,
            imageIdentityHash: imageIdentity.imageIdentityHash,
          },
        });
      }
      state = {
        ...state,
        workspaceVersion: state.workspaceVersion + 1,
        evaluation: input.evidence,
        conclusion: input.conclusion,
      };
      return state.workspaceVersion;
    },

    async clear(): Promise<void> {
      if (cleared) {
        return;
      }
      cleared = true;
      state = createEmptyWorkspaceSnapshot();
    },
  };
}
