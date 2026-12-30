/**
 * 柜体操作 Sheet：复制、删除与模型来源。
 *
 * 自 `screens/CabinetScreen.tsx` 拆分的页面子组件；状态与回调由页面以 `CabinetScreenState` 注入，
 * 组件只负责渲染与转发事件，不持有柜体业务规则。
 *
 * 确认边界：复制柜子是可逆的普通动作，点一次即执行；删除是不可逆动作，走共享
 * `ConfirmDialog`（对象 + 物品/收纳盒去向 + 回收站保留期，默认焦点在取消）。
 *
 * 视觉：动作行使用共享 `ListRow` + `RowButton`，只读提示使用共享 `Banner`；
 * 本文件不声明私有视觉类与内联样式。
 */
import { useEffect, useState } from "react";

import { Icon } from "../../../lib/icons";
import { Banner, ListRow, Sheet, Stack } from "../../../components/layout";
import { ConfirmDialog } from "../../../components/layout/ConfirmDialog";
import { RowButton } from "../../../components/ui";
import type { CabinetScreenState } from "../useCabinetScreenState";

export function CabinetActionsSheet({ state }: { state: CabinetScreenState }) {
  const { navigate, canWrite, duplicateCabinet, removeCabinet, cabinet, counts, menuOpen, setMenuOpen } =
    state;
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [copying, setCopying] = useState(false);

  useEffect(() => {
    if (!menuOpen) {
      setDeleteConfirmOpen(false);
    }
  }, [menuOpen]);

  const copy = async () => {
    if (!canWrite || copying) return;
    setCopying(true);
    // 复制失败由页面反馈条说明（action 层已统一映射错误），这里只负责收起菜单。
    await duplicateCabinet();
    setCopying(false);
    setMenuOpen(false);
  };

  const remove = async () => {
    await removeCabinet();
    setDeleteConfirmOpen(false);
  };

  return (
    <>
      <Sheet
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        title={cabinet.name}
        subtitle="柜子定义与操作"
      >
        <Stack gap="section">
          <div className="list-group" data-testid="cabinet-actions-sheet">
            <ListRow
              leading={
                <span className="list-row__icon" aria-hidden="true">
                  <Icon name="sliders" size={16} strokeWidth={1.9} />
                </span>
              }
              trailing={
                <span className="list-row__chevron" aria-hidden="true">
                  <Icon name="chevronRight" size={16} strokeWidth={2} />
                </span>
              }
            >
              <RowButton
                layout="stack"
                testId="cabinet-action-edit"
                disabled={!canWrite}
                onClick={() => {
                  if (!canWrite) return;
                  setMenuOpen(false);
                  navigate(`/new-cabinet?edit=${cabinet.id}`);
                }}
              >
                <span className="list-row__title">编辑柜子定义</span>
                <span className="list-row__caption">模板、尺寸、层数与抽屉结构</span>
              </RowButton>
            </ListRow>
            <ListRow
              leading={
                <span className="list-row__icon" aria-hidden="true">
                  <Icon name="layers" size={16} strokeWidth={1.9} />
                </span>
              }
              trailing={
                <span className="list-row__chevron" aria-hidden="true">
                  <Icon name="chevronRight" size={16} strokeWidth={2} />
                </span>
              }
            >
              <RowButton
                layout="stack"
                testId="cabinet-action-copy"
                disabled={!canWrite || copying}
                onClick={() => void copy()}
              >
                <span className="list-row__title">{copying ? "正在复制…" : "复制柜子"}</span>
                <span className="list-row__caption">复制结构，不含物品与收纳盒</span>
              </RowButton>
            </ListRow>
            <ListRow
              leading={
                <span className="list-row__icon" aria-hidden="true">
                  <Icon name="trash" size={16} strokeWidth={1.9} />
                </span>
              }
              trailing={
                <span className="list-row__chevron" aria-hidden="true">
                  <Icon name="chevronRight" size={16} strokeWidth={2} />
                </span>
              }
            >
              <RowButton
                layout="stack"
                testId="cabinet-action-delete"
                disabled={!canWrite}
                onClick={() => {
                  if (!canWrite) return;
                  setDeleteConfirmOpen(true);
                }}
              >
                <span className="list-row__title text-danger">删除柜子</span>
                <span className="list-row__caption">
                  {canWrite
                    ? "物品与收纳盒会进入待归位，柜子保留在回收站 30 天"
                    : "只读成员不能删除柜子"}
                </span>
              </RowButton>
            </ListRow>
          </div>
          {!canWrite && (
            <Banner
              icon="lock"
              title="只读"
              caption="只读成员可以浏览柜体，复制与删除需要编辑权限。"
              role="note"
              testId="cabinet-actions-readonly"
            />
          )}
        </Stack>
      </Sheet>

      <ConfirmDialog
        open={deleteConfirmOpen}
        title={`删除柜子「${cabinet.name}」？`}
        confirmLabel="删除柜子"
        cancelLabel="保留柜子"
        tone="danger"
        portalTarget=".app"
        testId="cabinet-delete-confirm"
        description={
          <div data-testid="cabinet-delete-consequence">
            <p className="inline-hint">
              柜内 {counts.items} 件物品与 {counts.containers} 个收纳盒会进入待归位；柜子进入回收站保留
              30 天，期间可以恢复。
            </p>
          </div>
        }
        onConfirm={remove}
        onCancel={() => setDeleteConfirmOpen(false)}
      />
    </>
  );
}
