/**
 * 物品 Inspector：行选中后的居中宽对话框（≥1280）/覆盖抽屉（<1280）。
 *
 * 结构：左侧只读档案（照片、库存、规格、位置、标签备注），右侧与客户端一致的编辑表单；
 * 底部 ActionBar 固定危险/次要操作与保存入口。`?item=` 仍是唯一选中状态，Esc/关闭按钮清 URL。
 *
 * 数据：`GET /items/:id` 详情；位置名称由位置树索引投影；库存写操作在 `ItemInventorySection`
 * 内复用 `features/inventory`，库存流水复用共享 `StockLogList`；编辑 payload/If-Match/409
 * 全部走 `useItemEditor` 与 `features/item/editor-fields`，不在视图内重写规则。
 */
import { useState } from "react";
import type { ItemDTO } from "@guiwei/shared";

import { DesktopInspector, DesktopInspectorSection } from "../../../components/desktop/Inspector";
import { Icon } from "../../../lib/icons";
import { specRows } from "../../../features/item/model";
import { ItemConflictBar } from "../../../features/item/components/ItemEditSheet";
import { describeAdminError, formatDateTime } from "../../../features/admin/model";
import { StockLogList } from "../../../features/inventory/components/StockLogList";
import "../../../features/inventory/inventory.css";
import { ItemEditorFields } from "./ItemEditorFields";
import { BorrowPanel } from "../../../features/borrow/components/BorrowPanel";
import { LotManageSheet } from "../../../features/inventory/components/LotManageSheet";
import { ItemPhotoManager } from "../../../features/item/components/ItemPhotoGallery";
import { ItemInventorySection } from "./ItemInventorySection";
import { useItemEditor } from "./useItemEditor";
import {
  itemNameMeta,
  itemStatusBadge,
  itemThumbUrl,
  resolveItemLocation,
  type LocationIndex,
} from "./items-model";
import styles from "../../../components/screens/AdminItems.module.css";

export interface ItemInspectorProps {
  /** Inspector 是否展开（关闭按钮只清 URL 选中项并收起面板）。 */
  open: boolean;
  /** 选中的物品 id（URL `?item=`）；`null` 渲染空态。 */
  itemId: string | null;
  locationIndex: LocationIndex | undefined;
  online: boolean;
  canWrite: boolean;
  onClose: () => void;
  onMoveToInbox: (item: ItemDTO) => void;
  onDelete: (item: ItemDTO) => void;
  onOpenInClient: (item: ItemDTO) => void;
  /** 行内操作（移动到…）在 Inspector 内也提供。 */
  onMove: (item: ItemDTO) => void;
}

/** 预览缩略图：主图/模型缩略优先，加载失败或缺失时用 clay 线条图标占位。 */
function ItemPreviewBox({ item }: { item: ItemDTO }) {
  const url = itemThumbUrl(item);
  const [failed, setFailed] = useState(false);
  if (!url || failed) {
    return (
      <div className={styles.preview} data-testid="admin-inspector-preview">
        <Icon name="box" size={40} strokeWidth={1.4} />
      </div>
    );
  }
  return (
    <div className={styles.preview} data-testid="admin-inspector-preview">
      <img src={url} alt="" onError={() => setFailed(true)} />
    </div>
  );
}

/** 规格键值：规格来自服务端 DTO，不虚构字段。 */
function SpecList({ rows }: { rows: { label: string; value: string }[] }) {
  if (rows.length === 0) return <p className="adm-hint">未登记规格。</p>;
  return (
    <dl className={`adm-inspector__specs ${styles.specs}`}>
      {rows.map((row) => (
        <div key={`${row.label}-${row.value}`}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** 物品 Inspector。 */
export function ItemInspector({
  open,
  itemId,
  locationIndex,
  online,
  canWrite,
  onClose,
  onMoveToInbox,
  onDelete,
  onOpenInClient,
  onMove,
}: ItemInspectorProps) {
  const editor = useItemEditor({ itemId, online, canWrite });
  const item = editor.item;
  const [lotSheetOpen, setLotSheetOpen] = useState(false);
  const [borrowFeedback, setBorrowFeedback] = useState<{ tone: "notice" | "error"; text: string } | null>(null);
  const location = item ? resolveItemLocation(item, locationIndex) : null;
  const status = item ? itemStatusBadge(item.status) : null;
  const writeBlocked = editor.writeBlocked;

  const actions = item ? (
    <div className="adm-inspector-actions" data-testid="admin-inspector-actions">
      <div className="adm-inspector-actions__secondary">
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => onMove(item)}
          disabled={Boolean(writeBlocked)}
          title={writeBlocked ?? "移动到格位"}
          data-testid="admin-inspector-action-move"
        >
          <Icon name="move" size={13} strokeWidth={1.9} />
          移动到…
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => onMoveToInbox(item)}
          disabled={Boolean(writeBlocked)}
          title={writeBlocked ?? "移入待归位"}
          data-testid="admin-inspector-action-inbox"
        >
          <Icon name="pin" size={13} strokeWidth={1.9} />
          移入待归位
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => onOpenInClient(item)}
          data-testid="admin-inspector-action-client"
        >
          <Icon name="arrowUpRight" size={13} strokeWidth={1.9} />
          在客户端打开
        </button>
        <button
          type="button"
          className="btn btn--danger-ghost btn--sm"
          onClick={() => onDelete(item)}
          disabled={Boolean(writeBlocked)}
          title={writeBlocked ?? "移入回收站"}
          data-testid="admin-inspector-action-delete"
        >
          <Icon name="trash" size={13} strokeWidth={1.9} />
          移入回收站
        </button>
      </div>
      <div className="adm-inspector-actions__primary">
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={onClose}
          data-testid="admin-inspector-action-close"
        >
          关闭
        </button>
        <button
          type="button"
          className="btn btn--primary btn--sm"
          onClick={editor.submit}
          disabled={!editor.draft || editor.busy || Boolean(writeBlocked)}
          title={writeBlocked ?? "保存修改"}
          data-testid="admin-inspector-action-save"
        >
          {editor.busy ? "正在保存…" : "保存修改"}
        </button>
      </div>
    </div>
  ) : undefined;

  return (
    <DesktopInspector
      open={open}
      title="物品详情"
      subtitle={item ? itemNameMeta(item) : undefined}
      meta={item?.id}
      onClose={onClose}
      actions={actions}
      testId="admin-inspector"
      closeTestId="admin-inspector-close"
      variant="dialog"
    >
      {!itemId && (
        <div className="adm-inspector__empty" data-testid="admin-inspector-empty">
          <div className={`adm-inspector__empty-glyph ${styles.emptyGlyph}`}>
            <Icon name="box" size={30} strokeWidth={1.5} />
          </div>
          <p className={`adm-inspector__empty-title ${styles.emptyTitle}`}>未选择物品</p>
          <p className="adm-hint">点击表格中的任意一行，查看规格、库存、位置并直接编辑。</p>
        </div>
      )}

      {itemId && editor.query.isPending && <p className="adm-hint">正在读取物品详情…</p>}
      {itemId && editor.query.isError && (
        <div className="adm-inline-error" role="alert">
          <span>物品详情加载失败：{describeAdminError(editor.query.error)}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void editor.query.refetch()}>
            重试
          </button>
        </div>
      )}

      {item && (
        <>
          <div className="adm-item-dialog__col adm-item-dialog__col--overview" data-testid="admin-inspector-overview">
            <section className="adm-inspector__hero">
              <ItemPreviewBox item={item} />
              <div className="adm-inspector__titles">
                <h3 className={styles.inspectorName}>{item.name}</h3>
                <div className="adm-inspector__badges">
                  <span className="badge">{itemNameMeta(item)}</span>
                  <span className={`badge badge--${status?.tone ?? "muted"}`} data-status={item.status}>
                    {status?.label ?? item.status}
                  </span>
                  {item.inventory?.low && (
                    <span className="badge badge--danger" data-testid="admin-inspector-low-badge">
                      低库存
                    </span>
                  )}
                </div>
                <p className="adm-hint">
                  {[item.brand, item.barcode].filter(Boolean).join(" · ") || "未登记品牌与条码"}
                </p>
              </div>
            </section>

            <DesktopInspectorSection id="specs" title="规格" aside={`更新 ${formatDateTime(item.updatedAt)}`}>
              <SpecList rows={specRows(item)} />
            </DesktopInspectorSection>

            <DesktopInspectorSection id="timeline" title="信息 / 时间线">
              <dl className={`adm-inspector__specs ${styles.specs}`}>
                <div>
                  <dt>入库日期</dt>
                  <dd>{formatDateTime(item.createdAt)}</dd>
                </div>
                <div>
                  <dt>最近使用</dt>
                  <dd>{formatDateTime(item.lastUsedAt)}</dd>
                </div>
                {item.purchaseDate && (
                  <div>
                    <dt>购买日期</dt>
                    <dd>{item.purchaseDate}</dd>
                  </div>
                )}
                {item.expiresAt && (
                  <div>
                    <dt>有效期至</dt>
                    <dd>{item.expiresAt}</dd>
                  </div>
                )}
              </dl>
            </DesktopInspectorSection>

            <DesktopInspectorSection
              id="location"
              title="位置"
              aside={location?.missing ? "位置已删除" : location?.inbox ? "待归位" : undefined}
            >
              {location && !location.inbox && !location.missing ? (
                <div className={`adm-inspector__crumbs ${styles.crumbs}`} data-testid="admin-inspector-location">
                  <span className="adm-inspector__crumb">
                    <Icon name="house" size={12} strokeWidth={1.8} />
                    {location.roomName}
                  </span>
                  <Icon name="chevronRight" size={10} strokeWidth={2.2} />
                  <span className="adm-inspector__crumb">
                    <Icon name="door" size={12} strokeWidth={1.8} />
                    {location.cabinetName}
                  </span>
                  <Icon name="chevronRight" size={10} strokeWidth={2.2} />
                  <span className="adm-inspector__crumb">
                    <Icon name="grid" size={12} strokeWidth={1.8} />
                    {location.cellLabel}
                  </span>
                  {location.containerName && (
                    <>
                      <Icon name="chevronRight" size={10} strokeWidth={2.2} />
                      <span className="adm-inspector__crumb">
                        <Icon name="layers" size={12} strokeWidth={1.8} />
                        {location.containerName}
                      </span>
                    </>
                  )}
                </div>
              ) : (
                <p className="adm-hint" data-testid="admin-inspector-location-empty">
                  {location?.missing
                    ? "柜子或格位已被移除；可重新移动到可用格位。"
                    : "这件物品还没有分配柜子与格位（待归位）。"}
                </p>
              )}
            </DesktopInspectorSection>

            <DesktopInspectorSection id="tags" title="标签与备注" aside={`${item.tags.length} 个标签`}>
              <div className="adm-inspector__tags">
                {item.tags.length > 0 ? (
                  item.tags.map((tag) => (
                    <span className="chip chip--tinted" key={tag.id}>
                      {tag.name}
                    </span>
                  ))
                ) : (
                  <p className="adm-hint">暂无标签</p>
                )}
              </div>
              {item.description ? (
                <blockquote className={`adm-inspector__note ${styles.note}`}>{item.description}</blockquote>
              ) : (
                <p className="adm-hint">暂无备注。</p>
              )}
            </DesktopInspectorSection>
          </div>

          <div className="adm-item-dialog__col adm-item-dialog__col--editor" data-testid="admin-inspector-editor">
            <header className="adm-inspector-editor__head">
              <h3 className="adm-inspector-editor__title">编辑物品</h3>
              <span className="adm-hint">信息与客户端物品编辑一致</span>
            </header>

            <DesktopInspectorSection
              id="status"
              title="物品状态"
              aside={item.inventory ? `剩余 ${item.inventory.remaining}/${item.inventory.total} ${item.inventory.unit}` : "按件"}
            >
              <ItemInventorySection item={item} canWrite={canWrite} online={online} />
              {item.lots.length > 0 && (
                <div className="adm-inspector__action-row">
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    disabled={Boolean(writeBlocked)}
                    title={writeBlocked ?? "编辑批次号/到期日或删除空批次"}
                    onClick={() => setLotSheetOpen(true)}
                    data-testid="admin-inspector-manage-lots"
                  >
                    管理批次（{item.lots.length}）
                  </button>
                </div>
              )}
              {item.inventory && (
                <div className={`adm-inspector__logs ${styles.logs}`} data-testid="admin-inspector-stock-logs">
                  <StockLogList itemId={item.id} unit={item.inventory.unit} />
                </div>
              )}
            </DesktopInspectorSection>

            <DesktopInspectorSection id="borrow" title="借还" aside={item.activeBorrow ? "借出中" : "在库"}>
              <BorrowPanel item={item} online={online} canWrite={canWrite} onFeedback={setBorrowFeedback} />
              {borrowFeedback && (
                <p
                  className={borrowFeedback.tone === "error" ? "text-danger" : "adm-hint"}
                  role={borrowFeedback.tone === "error" ? "alert" : "status"}
                  data-testid="admin-inspector-borrow-feedback"
                >
                  {borrowFeedback.text}
                </p>
              )}
            </DesktopInspectorSection>

            <DesktopInspectorSection id="photos" title="照片" aside={item.photos.length > 0 ? `${item.photos.length} 张` : "无照片"}>
              <ItemPhotoManager item={item} canWrite={canWrite} online={online} />
            </DesktopInspectorSection>

            {editor.draft ? (
              <ItemEditorFields
                draft={editor.draft}
                item={item}
                fieldErrors={editor.fieldErrors}
                onChange={editor.updateDraft}
                disabledReason={writeBlocked}
              />
            ) : (
              <p className="adm-hint">正在准备编辑表单…</p>
            )}

            {editor.conflict && (
              <ItemConflictBar
                conflict={editor.conflict}
                busy={editor.busy}
                onReload={editor.reloadFromServer}
                onReplay={editor.replay}
                onDismiss={editor.dismissConflict}
              />
            )}

            {editor.pendingStatus && (
              <div className={styles.confirm} role="alertdialog" data-testid="admin-inspector-status-confirm-panel">
                <p className="adm-hint">{editor.pendingStatusText}</p>
                <div className="adm-inspector__action-row">
                  <button
                    type="button"
                    className="btn btn--danger btn--sm"
                    onClick={editor.confirmStatusChange}
                    data-testid="admin-inspector-status-confirm"
                  >
                    确认更改
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={editor.cancelStatusChange}
                    data-testid="admin-inspector-status-cancel"
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            {editor.notice && (
              <div className="adm-inline-notice" role="status" data-testid="admin-inspector-save-notice">
                {editor.notice}
              </div>
            )}
            {editor.error && (
              <div className="adm-inline-error" role="alert" data-testid="admin-inspector-save-error">
                {editor.error}
              </div>
            )}
          </div>
        </>
      )}

      {item && (
        <LotManageSheet
          open={lotSheetOpen}
          item={item}
          canWrite={canWrite}
          onClose={() => setLotSheetOpen(false)}
          onFeedback={setBorrowFeedback}
        />
      )}
    </DesktopInspector>
  );
}
