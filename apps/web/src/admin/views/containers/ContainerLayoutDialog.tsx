/**
 * 收纳盒叠放布局对话框：只编辑格位叠放坐标。
 *
 * `ContainerStackDesigner` 编辑同格位顶层收纳盒的叠放（拖层/换位/占位宽度）；叠放坐标也可
 * 直接输入（层/列/占位），与服务端 `placement` schema 同范围。输入期间保留本地草稿，
 * 失焦/Enter 时才按整数范围收敛，避免键入中间态被重写。
 *
 * 保存：`PATCH /containers/:id/placement`（逐盒 If-Match）。内部隔板与收纳盒属性由
 * `ContainerEditDialog` 的共享编辑表单负责，本对话框不编辑隔板/名称/类型/颜色/容量；
 * 子盒与待归位容器不参与格位叠放。容量只展示，不阻止保存。
 * 写路径复用 `features/cabinet/mutations` 的 canonical（cabinetId 绑定）hook。
 */
import { useEffect, useMemo, useState } from "react";
import type { ContainerDTO, PlacementRequest } from "@guiwei/shared";

import { DesktopDialog } from "../../../components/desktop/Dialog";
import { PageState } from "../../../app/states/PageState";
import { ContainerStackDesigner } from "../../../features/container/ContainerStackDesigner";
import {
  parseIntegerDraft,
  resolveIntegerDraft,
  sanitizeIntegerDraft,
} from "../../../components/layout/controls-math";
import { useCellDetailQuery } from "../../../features/cabinet/scene/queries";
import { usePlaceContainerMutation } from "../../../features/cabinet/mutations";
import { containerPlacementLabel } from "../../../features/admin/adapters";
import { describeAdminError } from "../../../features/admin/model";
import {
  containerStackEditBlockedReason,
  isPlacementDirty,
  normalizePlacement,
  stackDesignerContainers,
} from "./container-view-model";
import styles from "../../../components/screens/AdminContainers.module.css";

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
  /** 离线时只能查看，保存被禁用。 */
  online?: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}

/** 收纳盒布局对话框。 */
export function ContainerLayoutDialog({
  container,
  online = true,
  onClose,
  onSaved,
}: ContainerLayoutDialogProps) {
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
  const patchPlacement = usePlaceContainerMutation(container.cabinetId);
  const busy = patchPlacement.isPending;
  const blocked = containerStackEditBlockedReason(container);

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
    setPlacement({
      layer: container.placement.layer,
      column: container.placement.column,
      units: container.placement.units,
    });
    setStackPlacements(new Map());
    setPlacementDrafts({});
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
    const normalizedMine = normalizePlacement(currentPlacement);
    const otherPlacementChanged = [...stackPlacements.entries()].some(([id, next]) => {
      if (id === container.id) return false;
      const sibling = siblings.find((entry) => entry.id === id);
      return sibling ? isPlacementDirty(sibling, normalizePlacement(next)) : false;
    });
    const placementChanged =
      isPlacementDirty(container, normalizedMine) || otherPlacementChanged;
    if (!placementChanged) {
      setError("没有需要保存的修改。");
      return;
    }
    if (!online) {
      setError("离线时只能查看，联网后才能保存叠放布局。");
      return;
    }
    try {
      // 当前收纳盒的坐标（数值输入与叠放编辑器共用同一状态），随后逐盒提交同格位其他盒子。
      if (isPlacementDirty(container, normalizedMine)) {
        await patchPlacement.mutateAsync({
          containerId: container.id,
          version: container.version,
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

      onSaved(`已保存「${container.name}」的叠放布局`);
      onClose();
    } catch (cause) {
      setError(describeAdminError(cause));
    }
  };

  return (
    <DesktopDialog
      open
      size="lg"
      title={`叠放布局「${container.name}」`}
      subtitle={`当前 ${containerPlacementLabel(container)} · 只调整格位叠放坐标，不改变容量`}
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
            disabled={busy || blocked !== null || !online}
            data-testid="admin-dialog-submit"
          >
            {busy ? "正在保存…" : "保存叠放"}
          </button>
        </>
      }
    >
      <div className="con-layout" data-testid="admin-container-layout-dialog">
          {blocked && (
            <p className={styles.layoutNote} data-testid="admin-container-layout-blocked">
              {blocked}
            </p>
          )}

          {!online && (
            <p className={styles.layoutNote} data-testid="admin-container-layout-offline">
              离线时只能查看，联网后才能保存叠放布局。
            </p>
          )}

          <section className="con-layout__section">
            <p className={styles.layoutHint}>
              叠放坐标只对顶层盒子生效：层号 0 表示落在格位底面，占位 1–4 单位按比例分配格位宽度。
              内部隔板与基本信息在「编辑收纳盒」中修改；容量只展示，不阻止保存。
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

          {error && (
            <p className={styles.layoutError} role="alert" data-testid="admin-feedback">
              {error}
            </p>
          )}
      </div>
    </DesktopDialog>
  );
}
