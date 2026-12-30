/**
 * 收纳盒布局对话框：内部隔板 + 叠放坐标。
 *
 * 复用共享视觉编辑器：
 * - `ContainerLayoutDesigner`（与手机/平板同一套列/层模型）编辑内部隔板；
 * - `ContainerStackDesigner` 编辑同格位顶层收纳盒的叠放（拖层/换位/占位宽度）；
 * - 叠放坐标也可直接输入（层/列/占位），与服务端 `placement` schema 同范围。
 *   输入期间保留本地草稿，失焦/Enter 时才按整数范围收敛，避免键入中间态被重写。
 *
 * 保存：内部隔板走 `PATCH /containers/:id`（整体替换 compartments），叠放走
 * `PATCH /containers/:id/placement`（逐盒 If-Match）。容量只展示，不阻止保存。
 * 写路径复用 `features/cabinet/mutations` 的 canonical（cabinetId 绑定）hook。
 */
import { useEffect, useMemo, useState } from "react";
import type { ContainerDTO, PlacementRequest } from "@guiwei/shared";

import { DesktopDialog } from "../../../components/desktop/Dialog";
import { PageState } from "../../../app/states/PageState";
import { ContainerLayoutDesigner } from "../../../features/container/ContainerLayoutDesigner";
import { ContainerStackDesigner } from "../../../features/container/ContainerStackDesigner";
import {
  parseIntegerDraft,
  resolveIntegerDraft,
  sanitizeIntegerDraft,
} from "../../../components/layout/controls-math";
import { useCellDetailQuery } from "../../../features/cabinet/scene/queries";
import {
  usePatchContainerMutation,
  usePlaceContainerMutation,
} from "../../../features/cabinet/mutations";
import {
  compartmentsPayload,
  containerColumns,
  containerPlacementLabel,
} from "../../../features/admin/adapters";
import { describeAdminError } from "../../../features/admin/model";
import {
  containerEditBlockedReason,
  isPlacementDirty,
  normalizePlacement,
  stackDesignerContainers,
} from "./container-view-model";
import styles from "../../../components/screens/AdminContainers.module.css";

type LayoutTab = "inner" | "stack";

/** 叠放坐标可编辑字段与输入范围；层/列无上界，占位 1–4 与服务端 schema 一致。 */
const PLACEMENT_BOUNDS: Record<keyof PlacementRequest, { min: number; max: number }> = {
  layer: { min: 0, max: Number.MAX_SAFE_INTEGER },
  column: { min: 0, max: Number.MAX_SAFE_INTEGER },
  units: { min: 1, max: 4 },
};

/** 对话框属性。 */
export interface ContainerLayoutDialogProps {
  /** 打开即代表有选中收纳盒；由视图按需挂载，避免空容器时也发查询。 */
  container: ContainerDTO;
  onClose: () => void;
  onSaved: (message: string) => void;
}

/** 收纳盒布局对话框。 */
export function ContainerLayoutDialog({
  container,
  onClose,
  onSaved,
}: ContainerLayoutDialogProps) {
  const [tab, setTab] = useState<LayoutTab>("inner");
  const [columns, setColumns] = useState(() => containerColumns(container));
  const [placement, setPlacement] = useState<PlacementRequest>({
    layer: container.placement.layer,
    column: container.placement.column,
    units: container.placement.units,
  });
  const [stackPlacements, setStackPlacements] = useState<Map<string, PlacementRequest>>(new Map());
  const [placementDrafts, setPlacementDrafts] = useState<
    Partial<Record<keyof PlacementRequest, string>>
  >({});
  const [error, setError] = useState<string | null>(null);
  const patch = usePatchContainerMutation(container.cabinetId);
  const patchPlacement = usePlaceContainerMutation(container.cabinetId);
  const busy = patch.isPending || patchPlacement.isPending;
  const blocked = containerEditBlockedReason(container);

  // 同格位顶层容器：既是叠放编辑器的输入，也是逐盒保存所需的版本来源。
  const cell = useCellDetailQuery(container.cabinetId, container.cellKey ?? undefined);
  const siblings = useMemo(
    () =>
      (cell.data?.containers ?? []).filter(
        (entry) => entry.parentContainerId === null && entry.deletedAt === null,
      ),
    [cell.data],
  );

  useEffect(() => {
    setColumns(containerColumns(container));
    setPlacement({
      layer: container.placement.layer,
      column: container.placement.column,
      units: container.placement.units,
    });
    setStackPlacements(new Map());
    setPlacementDrafts({});
    setTab("inner");
    setError(null);
  }, [container]);

  const stackContainers = useMemo(() => {
    const designer = stackDesignerContainers(siblings);
    return designer.map((entry) => {
      const pending = stackPlacements.get(entry.id);
      return pending ? { ...entry, placement: pending } : entry;
    });
  }, [siblings, stackPlacements]);

  const currentPlacement = stackPlacements.get(container.id) ?? placement;

  /** 数值输入与叠放编辑器共享同一坐标状态，避免两者互相覆盖。 */
  const editPlacement = (next: PlacementRequest) => {
    setPlacement(next);
    setStackPlacements((current) => {
      const map = new Map(current);
      map.set(container.id, next);
      return map;
    });
  };

  const beginPlacementDraft = (field: keyof PlacementRequest) => {
    setPlacementDrafts((current) => ({ ...current, [field]: String(currentPlacement[field]) }));
  };

  const changePlacementDraft = (field: keyof PlacementRequest, raw: string) => {
    const next = sanitizeIntegerDraft(raw, false);
    setPlacementDrafts((current) => ({ ...current, [field]: next }));
    const parsed = parseIntegerDraft(next);
    const { min, max } = PLACEMENT_BOUNDS[field];
    if (parsed === null || parsed < min || parsed > max) return;
    editPlacement({ ...currentPlacement, [field]: parsed });
  };

  const commitPlacementDraft = (field: keyof PlacementRequest) => {
    const raw = placementDrafts[field] ?? "";
    const bounds = PLACEMENT_BOUNDS[field];
    const next = resolveIntegerDraft(raw, currentPlacement[field], bounds.min, bounds.max);
    setPlacementDrafts((current) => {
      const nextDrafts = { ...current };
      delete nextDrafts[field];
      return nextDrafts;
    });
    if (next !== currentPlacement[field]) editPlacement({ ...currentPlacement, [field]: next });
  };

  const save = async () => {
    setError(null);
    const compartmentsChanged =
      JSON.stringify(columns) !== JSON.stringify(containerColumns(container));
    const normalizedMine = normalizePlacement(currentPlacement);
    const otherPlacementChanged = [...stackPlacements.entries()].some(([id, next]) => {
      if (id === container.id) return false;
      const sibling = siblings.find((entry) => entry.id === id);
      return sibling ? isPlacementDirty(sibling, normalizePlacement(next)) : false;
    });
    const placementChanged =
      isPlacementDirty(container, normalizedMine) || otherPlacementChanged;
    if (!compartmentsChanged && !placementChanged) {
      setError("没有需要保存的修改。");
      return;
    }

    let version = container.version;
    try {
      if (compartmentsChanged) {
        const response = await patch.mutateAsync({
          containerId: container.id,
          version,
          patch: { compartments: compartmentsPayload(columns) },
        });
        version = response.container.version;
      }

      // 当前收纳盒的坐标（数值输入与叠放编辑器共用同一状态），随后逐盒提交同格位其他盒子。
      if (isPlacementDirty(container, normalizedMine)) {
        await patchPlacement.mutateAsync({
          containerId: container.id,
          version,
          placement: normalizedMine,
        });
      }
      for (const [id, next] of stackPlacements) {
        if (id === container.id) continue;
        const sibling = siblings.find((entry) => entry.id === id);
        if (!sibling) continue;
        const normalized = normalizePlacement(next);
        if (!isPlacementDirty(sibling, normalized)) continue;
        await patchPlacement.mutateAsync({
          containerId: id,
          version: sibling.version,
          placement: normalized,
        });
      }

      onSaved(`已保存「${container.name}」的内部隔板与叠放布局`);
      onClose();
    } catch (cause) {
      setError(describeAdminError(cause));
    }
  };

  return (
    <DesktopDialog
      open
      size="lg"
      title={`布局「${container.name}」`}
      subtitle={`当前 ${containerPlacementLabel(container)} · 内部隔板只影响视觉分区，不改变件位容量`}
      onClose={onClose}
      testId="admin-dialog"
      footer={
        <>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onClose}
            data-testid="admin-dialog-cancel"
          >
            取消
          </button>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => void save()}
            disabled={busy || blocked !== null}
            data-testid="admin-dialog-submit"
          >
            {busy ? "正在保存…" : "保存布局"}
          </button>
        </>
      }
    >
      <div className="con-layout" data-testid="admin-container-layout-dialog">
          <div className="adm-inline-controls con-layout__tabs" role="tablist" aria-label="布局分类">
            {(
              [
                ["inner", "内部隔板"],
                ["stack", "叠放布局"],
              ] as [LayoutTab, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={tab === value}
                className="chip"
                onClick={() => setTab(value)}
                data-testid={`admin-container-layout-tab-${value}`}
              >
                {label}
              </button>
            ))}
          </div>

          {blocked && (
            <p className={styles.layoutNote} data-testid="admin-container-layout-blocked">
              {blocked}
            </p>
          )}

          {tab === "inner" ? (
            <section className="con-layout__section">
              <p className={styles.layoutHint}>
                拖动列间竖线调宽度、拖动层间横线调层高；每列层板独立，可做不对称隔板。
              </p>
              {columns.length > 0 && (
                <ContainerLayoutDesigner columns={columns} onChange={setColumns} variant="desktop" />
              )}
            </section>
          ) : (
            <section className="con-layout__section">
              <p className={styles.layoutHint}>
                叠放坐标只对顶层盒子生效：层号 0 表示落在格位底面，占位 1–4 单位按比例分配格位宽度。
                容量只展示，不阻止保存。
              </p>
              <div className="con-layout__coords">
                <label className={`con-layout__field ${styles.fieldLabel}`}>
                  <span>层号</span>
                  <input
                    type="number"
                    min={0}
                    value={placementDrafts.layer ?? String(currentPlacement.layer)}
                    data-testid="admin-container-layer"
                    onFocus={() => beginPlacementDraft("layer")}
                    onChange={(event) => changePlacementDraft("layer", event.target.value)}
                    onBlur={() => commitPlacementDraft("layer")}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") commitPlacementDraft("layer");
                    }}
                  />
                </label>
                <label className={`con-layout__field ${styles.fieldLabel}`}>
                  <span>列序</span>
                  <input
                    type="number"
                    min={0}
                    value={placementDrafts.column ?? String(currentPlacement.column)}
                    data-testid="admin-container-column"
                    onFocus={() => beginPlacementDraft("column")}
                    onChange={(event) => changePlacementDraft("column", event.target.value)}
                    onBlur={() => commitPlacementDraft("column")}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") commitPlacementDraft("column");
                    }}
                  />
                </label>
                <label className={`con-layout__field ${styles.fieldLabel}`}>
                  <span>占位（1–4）</span>
                  <input
                    type="number"
                    min={1}
                    max={4}
                    value={placementDrafts.units ?? String(currentPlacement.units)}
                    data-testid="admin-container-units"
                    onFocus={() => beginPlacementDraft("units")}
                    onChange={(event) => changePlacementDraft("units", event.target.value)}
                    onBlur={() => commitPlacementDraft("units")}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") commitPlacementDraft("units");
                    }}
                  />
                </label>
              </div>

              {cell.isPending && <PageState state="loading" title="正在加载同格位收纳盒…" />}
              {cell.isError && (
                <PageState
                  state="error"
                  error={cell.error}
                  title="同格位收纳盒加载失败"
                  actionLabel="重试"
                  onAction={() => void cell.refetch()}
                />
              )}
              {!cell.isPending && !cell.isError && stackContainers.length > 0 && (
                <ContainerStackDesigner
                  containers={stackContainers}
                  onChange={(updates) => {
                    setStackPlacements((current) => {
                      const next = new Map(current);
                      for (const update of updates) next.set(update.id, update.placement);
                      return next;
                    });
                    const mine = updates.find((update) => update.id === container.id);
                    if (mine) setPlacement(mine.placement);
                  }}
                />
              )}
              {[...stackPlacements.entries()].some(([id]) => id !== container.id) && (
                <p className={styles.layoutNote} data-testid="admin-container-layout-pending">
                  已调整同格位其他收纳盒的坐标，保存后一并提交。
                </p>
              )}
            </section>
          )}

          {error && (
            <p className={styles.layoutError} role="alert" data-testid="admin-feedback">
              {error}
            </p>
          )}
      </div>
    </DesktopDialog>
  );
}
