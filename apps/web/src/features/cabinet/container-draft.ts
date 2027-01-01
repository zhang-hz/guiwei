/**
 * 收纳盒表单草稿：编辑器字段与创建/编辑命令输入之间的唯一映射。
 *
 * 放置语义：顶层收纳盒带叠放坐标（层 = 编辑器「叠放层」- 1，列 = 当前顶层同类盒数量）；
 * 子盒（`parentContainerId` 非空）不带叠放坐标。容量覆盖为 0/空时不提交，交由类型默认值。
 * 容量只展示，草稿不参与任何容量裁决。
 *
 * 编辑草稿以打开表单时的字段为基线，只提交相对基线的变更；清空容量提交 `null`（恢复类型默认），
 * 与容量只展示的服务端口径一致。客户端与管理台共用这里的字段映射，禁止各自另写一套。
 */
import type { CreateContainerRequest, PatchContainerRequest } from "@guiwei/shared";

import type {
  Container,
  ContainerCompartmentColumn,
  StackPlacement,
} from "../../data/model";
import { compartmentsFromColumns } from "../container/layout";
import { toPlacementInput } from "./scene/adapter";

/** 收纳盒创建草稿（由新建 Sheet 的字段组装）。 */
export interface ContainerDraft {
  cellKey: string;
  kind: Container["kind"];
  name: string;
  color: string;
  parentContainerId?: string;
  placement?: StackPlacement;
  compartments?: Container["compartments"];
  capacityPoints?: number;
}

/** 新建收纳盒 Sheet 的可编辑字段。 */
export interface ContainerEditorInput {
  cellKey: string;
  kind: Container["kind"];
  name: string;
  color: string;
  parentContainerId: string | null;
  /** 编辑器里的叠放层（1 起）；仅顶层容器使用。 */
  stack: number;
  /** 同格位顶层容器数量（决定新盒的列序）。 */
  siblingCount: number;
  columns: ContainerCompartmentColumn[];
  /** 容量输入原值（件位）；空串表示使用类型默认。 */
  capacity: string;
}

/** 收纳盒创建与编辑表单的字段值（名称/类型/颜色/容量/叠放层/内部隔板）。 */
export interface ContainerEditorValues {
  /** 名称。 */
  name: string;
  /** 容器类型。 */
  kind: Container["kind"];
  /** 颜色（空串表示无颜色）。 */
  color: string;
  /** 编辑器中的叠放层（1 起）；编辑表单不渲染该字段，子盒也不使用。 */
  stack: number;
  /** 容量输入原值（件位）；空串表示按类型默认。 */
  capacity: string;
  /** 内部隔板列模型。 */
  columns: ContainerCompartmentColumn[];
}

/** 编辑表单的基线：打开表单时的持久化字段与归一化后的内部隔板。 */
export interface ContainerEditorSource {
  /** 当前名称。 */
  name: string;
  /** 当前类型。 */
  kind: Container["kind"];
  /** 当前颜色（可空）。 */
  color: string | null;
  /** 当前容量覆盖（件位）；`null` 表示类型默认。 */
  capacityPoints: number | null;
  /** 当前内部隔板列模型（已归一化）。 */
  columns: ContainerCompartmentColumn[];
}

/** 编辑提交结果：补丁与错误互斥，无变更时两者分别给出空补丁与说明。 */
export interface ContainerEditPatchResult {
  /** 只包含变更字段的 PATCH 请求；无变更或校验失败时为 `null`。 */
  patch: PatchContainerRequest | null;
  /** 无法提交的说明；成功生成补丁时为 `null`。 */
  error: string | null;
}

/** 容量输入解析：空/非数字/≤0 视为未配置，上限 999（共享契约）。 */
export function parseCapacityPoints(raw: string): number | undefined {
  if (raw.trim() === "") return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return Math.min(999, Math.round(parsed));
}

/** 颜色输入归一：空白视为无颜色，其它值保持原样（不静默改写既有自定义色）。 */
function normalizeEditorColor(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * 打开编辑表单时的字段预填。
 *
 * @param source 当前持久化字段与归一化内部隔板。
 * @returns 表单值；容量覆盖为 `null` 时预填空串，交由类型默认。
 */
export function containerEditorValuesFromSource(
  source: ContainerEditorSource,
): ContainerEditorValues {
  return {
    name: source.name,
    kind: source.kind,
    color: source.color ?? "",
    stack: 1,
    capacity: source.capacityPoints === null ? "" : String(source.capacityPoints),
    columns: source.columns.map((column) => ({
      ...column,
      rows: column.rows.map((row) => ({ ...row })),
    })),
  };
}

/**
 * 编辑表单值相对打开时基线生成 PATCH。
 *
 * 只提交发生变化的字段；名称空白/超长直接拒绝，容量清空或 0 以 `null` 提交（恢复类型默认），
 * 与既有容量输入语义保持一致。
 *
 * @param source 打开表单时的基线。
 * @param values 当前表单值。
 * @returns 仅含变更字段的补丁，或说明为何不能提交。
 */
export function containerEditPatchFromValues(
  source: ContainerEditorSource,
  values: ContainerEditorValues,
): ContainerEditPatchResult {
  const name = values.name.trim();
  if (name.length === 0) return { patch: null, error: "名称不能为空。" };
  if (name.length > 40) return { patch: null, error: "名称最多 40 个字符。" };

  const patch: PatchContainerRequest = {};
  if (name !== source.name) patch.name = name;
  if (values.kind !== source.kind) patch.kind = values.kind;

  const color = normalizeEditorColor(values.color);
  if (color !== normalizeEditorColor(source.color)) patch.color = color;

  const capacity = parseCapacityPoints(values.capacity);
  const capacityPoints = capacity === undefined ? null : capacity;
  if (capacityPoints !== source.capacityPoints) patch.capacityPoints = capacityPoints;

  const sourceCompartments = compartmentsFromColumns(source.columns);
  const nextCompartments = compartmentsFromColumns(values.columns);
  if (JSON.stringify(nextCompartments) !== JSON.stringify(sourceCompartments)) {
    patch.compartments = nextCompartments as unknown as Record<string, unknown>;
  }

  if (Object.keys(patch).length === 0) {
    return { patch: null, error: "没有需要保存的修改。" };
  }
  return { patch, error: null };
}

/** 编辑器字段 → 创建命令草稿。 */
export function containerDraftFromEditor(input: ContainerEditorInput): ContainerDraft {
  const capacityPoints = parseCapacityPoints(input.capacity);
  return {
    cellKey: input.cellKey,
    kind: input.kind,
    name: input.name.trim() || "收纳盒",
    color: input.color,
    parentContainerId: input.parentContainerId ?? undefined,
    placement: input.parentContainerId
      ? undefined
      : {
          layer: Math.max(0, Math.round(input.stack) - 1),
          column: Math.max(0, input.siblingCount),
          units: 1,
        },
    compartments: compartmentsFromColumns(input.columns),
    ...(capacityPoints === undefined ? {} : { capacityPoints }),
  };
}

/**
 * 创建草稿 → `POST /cells/:key/containers` 请求。
 *
 * 柜体页、格位快捷入口与管理台都经这一函数组装请求，避免各自复制字段映射；
 * 叠放坐标在这里统一规整，子盒不带叠放坐标。容量只写展示值。
 */
export function createContainerRequestFromDraft(
  draft: ContainerDraft,
): CreateContainerRequest {
  return {
    kind: draft.kind,
    name: draft.name,
    color: draft.color,
    parentContainerId: draft.parentContainerId ?? null,
    placement: draft.placement ? toPlacementInput(draft.placement) : undefined,
    compartments: draft.compartments as unknown as Record<string, unknown> | undefined,
    capacityPoints: draft.capacityPoints,
  };
}
