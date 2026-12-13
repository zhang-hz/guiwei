/**
 * 收纳盒创建草稿：编辑器字段 → 创建命令输入。
 *
 * 放置语义：顶层收纳盒带叠放坐标（层 = 编辑器「叠放层」- 1，列 = 当前顶层同类盒数量）；
 * 子盒（`parentContainerId` 非空）不带叠放坐标。容量覆盖为 0/空时不提交，交由类型默认值。
 * 容量只展示，草稿不参与任何容量裁决。
 */
import type { CreateContainerRequest } from "@guiwei/shared";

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

/** 容量输入解析：空/非数字/≤0 视为未配置，上限 999（共享契约）。 */
export function parseCapacityPoints(raw: string): number | undefined {
  if (raw.trim() === "") return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return Math.min(999, Math.round(parsed));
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
