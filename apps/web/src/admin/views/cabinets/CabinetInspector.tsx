/**
 * 柜子 Inspector：选中柜子的摘要、结构要点与动作入口。
 *
 * 只读展示 + 动作转发；数据来自柜子 DTO 与共享结构纯函数，不在这里重算格位/容量。
 */
import type { ReactNode } from "react";
import type { CabinetDTO } from "@guiwei/shared";

import { MetaRow } from "../../../components/Bits";
import { DesktopInspector, DesktopInspectorSection } from "../../../components/desktop/Inspector";
import { formatDateTime } from "../../../features/admin/model";
import {
  cabinetCells,
  cabinetDimLabel,
  cabinetRowCount,
  cabinetTemplateLabel,
  roomNameById,
} from "./cabinet-view-model";
import type { Room } from "@guiwei/shared";
import styles from "../../../components/screens/AdminCabinets.module.css";

/** Inspector 属性。 */
export interface CabinetInspectorProps {
  open: boolean;
  cabinet: CabinetDTO | null;
  rooms: readonly Room[];
  /** 物品数（位置树聚合，可能未加载）。 */
  itemCount: number | null;
  onClose: () => void;
  onEdit: (cabinet: CabinetDTO) => void;
  onView3D: (cabinet: CabinetDTO) => void;
  onDelete: (cabinet: CabinetDTO) => void;
  /** 复制按钮（canonical id 绑定 hook 需按柜体实例化，由视图注入）。 */
  copyAction?: ReactNode;
}

/** 柜子 Inspector。 */
export function CabinetInspector({
  open,
  cabinet,
  rooms,
  itemCount,
  onClose,
  onEdit,
  onView3D,
  onDelete,
  copyAction,
}: CabinetInspectorProps) {
  return (
    <DesktopInspector
      open={open && cabinet !== null}
      title={cabinet?.name ?? "柜子"}
      subtitle={cabinet ? `${roomNameById(rooms, cabinet.roomId)} · ${cabinetTemplateLabel(cabinet.template)}` : undefined}
      meta={cabinet ? `#${cabinet.id}` : undefined}
      onClose={onClose}
      actions={
        cabinet ? (
          <>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => onView3D(cabinet)}
              data-testid="admin-inspector-action-3d"
            >
              柜内 3D
            </button>
            {copyAction}
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => onEdit(cabinet)}
              data-testid="admin-inspector-action-edit"
            >
              编辑
            </button>
            <button
              type="button"
              className="btn btn--danger-ghost btn--sm"
              onClick={() => onDelete(cabinet)}
              data-testid="admin-inspector-action-delete"
            >
              删除
            </button>
          </>
        ) : undefined
      }
    >
      {cabinet && (
        <>
          <DesktopInspectorSection id="summary" title="摘要">
            <MetaRow label="房间">{roomNameById(rooms, cabinet.roomId)}</MetaRow>
            <MetaRow label="模板">{cabinetTemplateLabel(cabinet.template)}</MetaRow>
            <MetaRow label="尺寸">{cabinetDimLabel(cabinet)}</MetaRow>
            <MetaRow label="格位">{cabinetCells(cabinet)} 个</MetaRow>
            <MetaRow label="层数">{cabinetRowCount(cabinet)} 层</MetaRow>
            <MetaRow label="物品数">
              {itemCount === null ? "统计中…" : `${itemCount} 件（格位与顶层收纳盒）`}
            </MetaRow>
            <MetaRow label="更新时间">{formatDateTime(cabinet.updatedAt)}</MetaRow>
          </DesktopInspectorSection>

          <DesktopInspectorSection
            id="structure"
            title="结构"
            aside={`修订 #${cabinet.structureRevision}`}
          >
            <div className="cab-inspector__sections">
              {cabinet.structure.sections.map((section, index) => (
                <div className={`cab-inspector__section ${styles.section}`} key={section.id}>
                  <span className={`cab-inspector__section-title ${styles.sectionTitle}`}>分区 {index + 1}</span>
                  <span className={`cab-inspector__section-meta ${styles.sectionMeta}`}>
                    宽 {Math.round(section.widthRatio * 100)}% · {section.rows.length} 层
                  </span>
                  <span className={`cab-inspector__section-rows ${styles.sectionRows}`}>
                    {section.rows
                      .map((row) =>
                        row.kind === "drawer"
                          ? "抽屉"
                          : row.kind === "hanging"
                            ? "挂衣"
                            : `${row.slots} 格`,
                      )
                      .join(" / ")}
                  </span>
                </div>
              ))}
            </div>
            <p className={styles.inspectorNote}>
              结构编辑会重新生成格位；被移除格位上的物品与收纳盒会进入待归位，不会删除数据。
            </p>
          </DesktopInspectorSection>

          {cabinet.note && (
            <DesktopInspectorSection id="note" title="备注">
              <p className={styles.inspectorNote}>{cabinet.note}</p>
            </DesktopInspectorSection>
          )}

          <DesktopInspectorSection id="version" title="版本">
            <MetaRow label="版本">v{cabinet.version}</MetaRow>
            <MetaRow label="结构生成器">v{cabinet.generatorVersion}</MetaRow>
            <MetaRow label="创建时间">{formatDateTime(cabinet.createdAt)}</MetaRow>
            <p className={styles.inspectorNote}>
              复制只复制结构与属性，不含物品与收纳盒；删除采用 `strategy=inbox`，内容进入待归位。
            </p>
          </DesktopInspectorSection>
        </>
      )}
    </DesktopInspector>
  );
}
