/**
 * 收纳盒 Inspector：选中收纳盒的摘要、位置路径、容量展示与动作入口。
 *
 * 数据与文案复用 `container-view-model` / `features/admin/adapters`；容量只展示、不裁决。
 * 动作只是入口（编辑收纳盒 / 叠放 / 移动 / 删除 / 在 3D 中查看所属柜子），真正的写操作在
 * 对话框内完成；子盒与待归位容器仍可编辑基本信息与内部隔板，只是不参与格位叠放。
 */
import type { ContainerDTO } from "@guiwei/shared";

import { MetaRow } from "../../../components/Bits";
import { DesktopInspector, DesktopInspectorSection } from "../../../components/desktop/Inspector";
import {
  CONTAINER_KIND_LABELS,
  containerLocationLabel,
  containerPlacementLabel,
} from "../../../features/admin/adapters";
import { canEditPlacement } from "./container-view-model";
import styles from "../../../components/screens/AdminContainers.module.css";

/** Inspector 属性。 */
export interface ContainerInspectorProps {
  open: boolean;
  container: ContainerDTO | null;
  /** 所属柜体名称（列表接口可能不带 cabinetName 时补充）。 */
  cabinetName: string;
  onClose: () => void;
  onEdit: (container: ContainerDTO) => void;
  onEditStack: (container: ContainerDTO) => void;
  onMove: (container: ContainerDTO) => void;
  onDelete: (container: ContainerDTO) => void;
  onView3D: (container: ContainerDTO) => void;
  online: boolean;
}

/** 收纳盒 Inspector。 */
export function ContainerInspector({
  open,
  container,
  cabinetName,
  onClose,
  onEdit,
  onEditStack,
  onMove,
  onDelete,
  onView3D,
  online,
}: ContainerInspectorProps) {
  const topLevel = container !== null && container.parentContainerId === null;
  return (
    <DesktopInspector
      open={open && container !== null}
      title={container?.name ?? "收纳盒"}
      subtitle={
        container
          ? `${CONTAINER_KIND_LABELS[container.kind]} · ${cabinetName || "所属柜体未知"}`
          : undefined
      }
      meta={container ? `v${container.version}` : undefined}
      onClose={onClose}
      actions={
        container ? (
          <>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={!online}
              onClick={() => onEdit(container)}
              data-testid="admin-inspector-action-edit"
            >
              编辑收纳盒
            </button>
            {canEditPlacement(container) && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={!online}
                onClick={() => onEditStack(container)}
                data-testid="admin-inspector-action-stack"
              >
                叠放
              </button>
            )}
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => onView3D(container)}
              data-testid="admin-inspector-action-3d"
            >
              在 3D 查看
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              disabled={!online}
              onClick={() => onMove(container)}
              data-testid="admin-inspector-action-move"
            >
              移动
            </button>
            <button
              type="button"
              className="btn btn--danger-ghost btn--sm"
              disabled={!online}
              onClick={() => onDelete(container)}
              data-testid="admin-inspector-action-delete"
            >
              删除
            </button>
          </>
        ) : undefined
      }
    >
      {container && (
        <>
          <DesktopInspectorSection id="summary" title="摘要">
            <MetaRow label="类型">{CONTAINER_KIND_LABELS[container.kind]}</MetaRow>
            <MetaRow label="所属柜体">{cabinetName || container.cabinetId}</MetaRow>
            <MetaRow label="位置">
              {container.cellKey
                ? containerLocationLabel({ ...container, cabinetName: cabinetName || undefined })
                : "待归位"}
            </MetaRow>
            <MetaRow label="嵌套">{topLevel ? "顶层容器" : "子容器（不参与格位叠放）"}</MetaRow>
            <MetaRow label="内容物">{container.itemCount} 件 · {container.childCount} 子盒</MetaRow>
          </DesktopInspectorSection>

          <DesktopInspectorSection id="capacity" title="容量">
            {container.capacity ? (
              <>
                <MetaRow label="已用 / 配置">
                  {container.capacity.usedPoints}/{container.capacity.capacityPoints} 件位
                </MetaRow>
                <MetaRow label="超出">
                  {container.capacity.over > 0 ? `${container.capacity.over} 件位` : "未超出"}
                </MetaRow>
                <p className={styles.inspectorNote}>
                  容量只提示，不阻止保存或移动；可在「编辑收纳盒」中修改。
                </p>
              </>
            ) : (
              <p className={styles.inspectorNote}>
                未配置容量；可在「编辑收纳盒」中填写覆盖值，留空按类型默认。容量只提示，不阻止任何写入。
              </p>
            )}
          </DesktopInspectorSection>

          <DesktopInspectorSection id="placement" title="层列坐标">
            {topLevel ? (
              <>
                <MetaRow label="层号">{container.placement.layer + 1}</MetaRow>
                <MetaRow label="列序">{container.placement.column + 1}</MetaRow>
                <MetaRow label="占位">{container.placement.units} 单位</MetaRow>
                <p className={styles.inspectorNote}>{containerPlacementLabel(container)}</p>
              </>
            ) : (
              <p className={styles.inspectorNote}>
                子容器跟随父容器移动，不参与格位叠放；可编辑基本信息与内部隔板，叠放坐标不可用。
              </p>
            )}
          </DesktopInspectorSection>

          <DesktopInspectorSection id="actions-hint" title="说明">
            <p className={styles.inspectorNote}>
              编辑收纳盒可修改名称、类型、颜色、容量与内部隔板；移动会携带子盒与内部物品；
              删除是软删到 30 天回收站，策略只决定内容物上移父级还是进入待归位。容量只提示，
              不阻止保存或移动。
            </p>
          </DesktopInspectorSection>
        </>
      )}
    </DesktopInspector>
  );
}
