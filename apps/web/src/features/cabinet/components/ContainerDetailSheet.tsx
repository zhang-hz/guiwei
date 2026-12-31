/**
 * 收纳盒详情 Sheet：概览、盒内物品、标签与编码、管理与危险操作。
 *
 * 自 `screens/CabinetScreen.tsx` 拆分的页面子组件；状态与回调由页面以
 * `CabinetScreenState` 注入，组件只负责渲染与转发事件，不持有柜体业务规则。
 *
 * 信息架构（自上而下）：
 * 1. 页头：名称 +「收纳盒 · 已打开/已合上」；
 * 2. 概览：容量只读（已用/总件位 + 类型默认或已配置）、位置、叠放层，使用共享
 *    `.list-group` + `ListRow` 承载并与其它区块形成分隔；容量超出、只读等提示由共享
 *    `Banner` / `StatePanel` 表达。容量配置收进独立的容量 Sheet，详情页不内联输入框
 *    与保存按钮；不再显示容量占用条；
 * 3. 盒内小盒（有嵌套时）与盒内物品：各自独立区块，标题右侧给数量；行内点击走共享
 *    `RowButton`，空态走共享 `StatePanel`；物品行首用服务端主图缩略 URL 懒加载，
 *    无主图时回退共享列表行的盒形图标，不逐行创建 WebGL 预览；盒内物品空态使用
 *    `StatePanel` 的 compact 密度，避免空收纳盒在 Sheet 内被空态占去近半屏；
 * 4. 标签与编码：码行（复制）+「打印/分享标签」文字动作；
 * 5. 管理：每行一个动作的共享列表行，不再用一排同形按钮；
 * 6. 危险区：删除收纳盒单独一行，二次确认与内容物去向由 ConfirmFlow 承担。
 *
 * 底部唯一主操作由状态决定（已合上 → 打开、已打开且可写 → 放入物品、
 * 已打开只读 → 合上）：它经 Sheet footer 的 `ActionDock` 悬浮呈现，footer 透明、
 * 按钮之外没有第二条固定操作条；其余动作只以内容区块的低层级行表达。
 *
 * 视觉：只使用共享布局原语与共享组件；本文件不声明 margin/gap/字号/分隔线/内联视觉样式。
 * 文字溢出统一用 `u-clamp-1` / `u-wrap` 工具类；标签行保持 `LabelStatusRow` 自身契约。
 */
import { useEffect, useState } from "react";

import { containerCapacity } from "@guiwei/shared/pure";

import { Icon, type IconName } from "../../../lib/icons";
import { Radio } from "../../../components/fields";
import {
  ActionBar,
  ActionDock,
  Banner,
  FormField,
  ListRow,
  NumberStepper,
  SettingsRow,
  Sheet,
  SheetSection,
  Stack,
  StatePanel,
  type ActionDockPrimary,
} from "../../../components/layout";
import { LinkButton, RowButton } from "../../../components/ui";
import { ConfirmFlow } from "../../../components/patterns";
import listsStyles from "../../../components/screens/ItemLists.module.css";
import "../../item/item-lists.css";
import { LabelStatusRow } from "../../labels/components/LabelStatusRow";
import { stockLabel } from "../../../data/model";
import { containerKindLabel, type SceneItem } from "../scene/adapter";
import {
  capacityOverText,
  containerDeleteConfirmText,
  containerDeleteStrategyOptions,
  type ContainerDeleteStrategy,
} from "../scene/view-model";
import type { CabinetScreenState } from "../useCabinetScreenState";

/** 容量输入允许的件位区间（与服务端 `capacityPoints` 约束一致）。 */
const CAPACITY_MIN = 0;
const CAPACITY_MAX = 999;

/** 物品行行首：服务端主图懒加载；没有主图时复用共享列表行的回退图标。 */
function itemRowLeading(item: SceneItem) {
  return item.thumbUrl ? (
    <img
      className={`${listsStyles.rowThumb} item-list-row__thumb`}
      src={item.thumbUrl}
      alt=""
      loading="lazy"
      decoding="async"
    />
  ) : (
    <span
      className={`${listsStyles.rowThumb} item-list-row__thumb ${listsStyles.rowThumbFallback} item-list-row__thumb--fallback`}
      aria-hidden="true"
    >
      <Icon name="box" size={18} strokeWidth={1.8} />
    </span>
  );
}

/** 管理区动作行：共享列表行结构 + 可点主体；行尾固定 chevron，不承载第二个同权动作。 */
function actionRow({
  icon,
  title,
  caption,
  testId,
  disabled,
  onClick,
}: {
  icon: IconName;
  title: string;
  caption: string;
  testId: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <ListRow
      leading={
        <span className="list-row__icon" aria-hidden="true">
          <Icon name={icon} size={16} strokeWidth={1.9} />
        </span>
      }
      trailing={
        <span className="list-row__chevron" aria-hidden="true">
          <Icon name="chevronRight" size={16} strokeWidth={2} />
        </span>
      }
    >
      <RowButton layout="stack" testId={testId} disabled={disabled} onClick={onClick}>
        <span className="list-row__title">{title}</span>
        <span className="list-row__caption u-wrap">{caption}</span>
      </RowButton>
    </ListRow>
  );
}

export function ContainerDetailSheet({ state }: { state: CabinetScreenState }) {
  const {
    navigate,
    canWrite,
    readOnlyReason,
    cabinet,
    openContainerIds,
    containerSheetId,
    setContainerSheetId,
    setMoveContainerId,
    toggleContainer,
    activeContainer,
    containerIsOpen,
    containerItems,
    childrenContainers,
    containerPathText,
    openContainerEditor,
    openContainerLayout,
    siblingContainers,
    activePlacement,
    moveContainerStack,
    deleteActiveContainer,
    saveContainerCapacity,
  } = state;
  const capacity = activeContainer?.displayCapacity;
  const capacityPoints = capacity?.capacityPoints ?? 0;
  const overText = capacity ? capacityOverText(capacity) : null;
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteStrategy, setDeleteStrategy] =
    useState<ContainerDeleteStrategy>("move_to_parent");
  const [capacityOpen, setCapacityOpen] = useState(false);
  const [capacityDraft, setCapacityDraft] = useState(0);
  const [capacityError, setCapacityError] = useState<string | null>(null);
  const [capacityBusy, setCapacityBusy] = useState(false);

  const activeContainerId = activeContainer?.id ?? null;
  const activeKind = activeContainer?.kind;
  const kindLabel = activeKind ? containerKindLabel(activeKind) : "收纳盒";
  const typeDefaultPoints = activeKind ? containerCapacity(activeKind, null) : capacityPoints;
  const defaultCapacity = capacity?.capacityPoints ?? 0;
  const configuredCapacity = activeContainer?.capacity ?? null;

  // 切换收纳盒时收起附着在详情上的浮层：容量草稿在打开容量 Sheet 时按当前值初始化，
  // 删除策略在打开确认层时重置，这里只处理「换了一个收纳盒」时的残留浮层。
  useEffect(() => {
    setDeleteOpen(false);
    setDeleteStrategy("move_to_parent");
    setCapacityOpen(false);
    setCapacityError(null);
    setCapacityBusy(false);
  }, [containerSheetId, activeContainerId]);

  const writeReason = canWrite ? null : (readOnlyReason ?? "只读成员不能修改这个收纳盒");
  // 行内说明只放一句短原因（完整权限说明在页首 notice）；长句在单行行尾会被省略。
  const writeRowReason = canWrite ? null : "只读成员不能修改收纳盒";

  const openCapacitySheet = () => {
    if (!canWrite) return;
    setCapacityDraft(configuredCapacity ?? defaultCapacity);
    setCapacityError(null);
    setCapacityOpen(true);
  };

  const saveCapacity = async () => {
    if (!activeContainer || capacityBusy) return;
    setCapacityError(null);
    setCapacityBusy(true);
    // 0 与「恢复默认」等价：持久化为 null，交由共享默认值派生。
    const ok = await saveContainerCapacity(
      activeContainer.id,
      capacityDraft === 0 ? null : capacityDraft,
    );
    setCapacityBusy(false);
    if (ok) setCapacityOpen(false);
    else setCapacityError("容量没有保存成功，可以重试。");
  };

  const restoreDefaultCapacity = async () => {
    if (!activeContainer || capacityBusy) return;
    setCapacityError(null);
    setCapacityBusy(true);
    const ok = await saveContainerCapacity(activeContainer.id, null);
    setCapacityBusy(false);
    if (ok) setCapacityOpen(false);
    else setCapacityError("恢复默认没有成功，可以重试。");
  };

  const confirmDelete = async () => {
    await deleteActiveContainer(deleteStrategy);
    setDeleteOpen(false);
  };

  // 底部唯一主操作按状态切换：只有「合上 / 打开 / 放入物品」三态之一成为主任务。
  const dockPrimary: ActionDockPrimary | undefined = activeContainer
    ? !containerIsOpen
      ? {
          label: `打开${kindLabel}`,
          icon: "layers",
          testId: "container-dock-primary",
          onClick: () => toggleContainer(activeContainer.id),
        }
      : canWrite
        ? {
            label: "放入物品",
            icon: "plus",
            testId: "container-dock-primary",
            onClick: () =>
              navigate(
                `/add?cabinet=${cabinet.id}&cell=${activeContainer.cellKey}&container=${activeContainer.id}`,
              ),
          }
        : {
            label: `合上${kindLabel}`,
            icon: "box",
            testId: "container-dock-primary",
            onClick: () => toggleContainer(activeContainer.id),
          }
    : undefined;

  const deleteOptions = containerDeleteStrategyOptions();
  const deleteConfirmText = activeContainer
    ? containerDeleteConfirmText({
        name: activeContainer.name,
        itemCount: activeContainer.itemCount,
        strategy: deleteStrategy,
      })
    : "";

  return (
    <>
      <Sheet
        open={Boolean(containerSheetId)}
        onClose={() => setContainerSheetId(null)}
        title={activeContainer?.name ?? "收纳盒"}
        subtitle={
          activeContainer
            ? `${containerKindLabel(activeContainer.kind)} · ${containerIsOpen ? "已打开" : "已合上"}`
            : ""
        }
        footer={
          dockPrimary ? (
            <ActionDock primary={dockPrimary} testId="container-detail-dock" />
          ) : undefined
        }
      >
        {activeContainer && capacity && (
          <Stack gap="section" data-testid="container-detail-sheet">
            {!canWrite && (
              <p className="permission-notice" data-testid="container-readonly-notice">
                <Icon name="lock" size={13} strokeWidth={2} />
                {writeReason}
              </p>
            )}

            <SheetSection title="概览" testId="container-overview">
              <Stack gap="group">
                <div className="list-group">
                  <ListRow
                    testId="cabinet-container-capacity"
                    leading={
                      <span className="list-row__icon" aria-hidden="true">
                        <Icon name="layers" size={16} strokeWidth={1.9} />
                      </span>
                    }
                    title="容量"
                    caption={
                      configuredCapacity
                        ? `已用 ${capacity.usedPoints} / ${capacityPoints} 件位 · 使用自定义容量`
                        : `已用 ${capacity.usedPoints} / ${capacityPoints} 件位 · 类型默认容量 ${typeDefaultPoints} 件位`
                    }
                    trailing={
                      <LinkButton
                        testId="container-capacity-open"
                        disabled={!canWrite}
                        onClick={openCapacitySheet}
                      >
                        调整
                      </LinkButton>
                    }
                  />
                  <ListRow
                    testId="container-path-row"
                    leading={
                      <span className="list-row__icon" aria-hidden="true">
                        <Icon name="pin" size={16} strokeWidth={1.9} />
                      </span>
                    }
                  >
                    <span className="list-row__title">位置</span>
                    <span className="list-row__caption u-wrap">{containerPathText}</span>
                  </ListRow>
                  {siblingContainers.length > 1 && activePlacement && (
                    <ListRow
                      testId="container-stack-row"
                      leading={
                        <span className="list-row__icon" aria-hidden="true">
                          <Icon name="layers" size={16} strokeWidth={1.9} />
                        </span>
                      }
                      title="叠放层"
                      caption={`第 ${activePlacement.layer + 1} 层 · 占 ${activePlacement.units} 列`}
                      trailing={
                        <Stack direction="horizontal" gap="tight">
                          <LinkButton
                            disabled={!canWrite || activePlacement.layer <= 0}
                            onClick={() => void moveContainerStack(-1)}
                          >
                            上一层
                          </LinkButton>
                          <LinkButton
                            disabled={!canWrite || activePlacement.layer >= 3}
                            onClick={() => void moveContainerStack(1)}
                          >
                            下一层
                          </LinkButton>
                        </Stack>
                      }
                    />
                  )}
                </div>
                {overText && (
                  <Banner
                    icon="layers"
                    title={overText}
                    role="status"
                    testId="container-capacity-over"
                  />
                )}
              </Stack>
            </SheetSection>

            {childrenContainers.length > 0 && (
              <SheetSection
                title="盒内小盒"
                aside={`${childrenContainers.length} 个`}
                testId="container-children"
              >
                <div className="list-group">
                  {childrenContainers.map((child) => {
                    const childOpen = openContainerIds.includes(child.id);
                    return (
                      <ListRow
                        key={child.id}
                        leading={
                          <span className="list-row__icon" aria-hidden="true">
                            <Icon name="box" size={16} strokeWidth={1.9} />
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
                          pressed={childOpen}
                          testId={`cabinet-child-container-${child.id}`}
                          onClick={() => toggleContainer(child.id)}
                        >
                          <span className="list-row__title u-wrap">{child.name}</span>
                          <span className="list-row__caption">
                            {childOpen ? "已打开" : "已合上"} · {child.itemCount} 件物品
                          </span>
                        </RowButton>
                      </ListRow>
                    );
                  })}
                </div>
              </SheetSection>
            )}

            <SheetSection
              title="盒内物品"
              aside={`${containerItems.length} 件`}
              testId="container-items"
            >
              {containerItems.length === 0 ? (
                <StatePanel
                  kind="empty"
                  icon="box"
                  title={`这个${kindLabel}还是空的`}
                  density="compact"
                  testId="container-items-empty"
                />
              ) : (
                <div className="list-group">
                  {containerItems.map((item) => (
                    <ListRow
                      key={item.id}
                      leading={itemRowLeading(item)}
                      trailing={
                        <span className="list-row__chevron" aria-hidden="true">
                          <Icon name="chevronRight" size={16} strokeWidth={2} />
                        </span>
                      }
                    >
                      <RowButton
                        layout="stack"
                        testId={`container-item-${item.id}`}
                        onClick={() => navigate(`/items/${item.id}`)}
                      >
                        <span className="list-row__title u-wrap">{item.name}</span>
                        <span className="list-row__caption">
                          {item.category}
                          {stockLabel(item) ? ` · ${stockLabel(item)}` : ""}
                          {item.quantity > 1 ? ` · 共 ${item.quantity} 件` : ""}
                        </span>
                      </RowButton>
                    </ListRow>
                  ))}
                </div>
              )}
            </SheetSection>

            <SheetSection title="标签与编码" testId="container-labels">
              <LabelStatusRow
                entityType="container"
                entityId={activeContainer.id}
                entityName={activeContainer.name ?? "收纳盒"}
                canWrite={canWrite}
                testId="container-label-status"
                actionLabel="打印 / 分享标签"
              />
            </SheetSection>

            <SheetSection title="管理" testId="container-manage">
              <div className="list-group" data-testid="container-manage-actions">
                {actionRow({
                  icon: "box",
                  title: containerIsOpen ? `合上${kindLabel}` : `打开${kindLabel}`,
                  caption: containerIsOpen
                    ? "合上后，盒内物品不在 3D 柜体中显示"
                    : "打开后，盒内物品在 3D 柜体中显示",
                  testId: "container-toggle-open",
                  onClick: () => toggleContainer(activeContainer.id),
                })}
                {actionRow({
                  icon: "sliders",
                  title: "编辑内部分隔",
                  caption: canWrite
                    ? "调整隔板，把盒内分成多个分区"
                    : (writeRowReason ?? ""),
                  testId: "container-edit-layout",
                  disabled: !canWrite,
                  onClick: () => openContainerLayout(activeContainer),
                })}
                {actionRow({
                  icon: "move",
                  title: "移动位置",
                  caption: canWrite
                    ? "移到其他格位，或调整叠放位置"
                    : (writeRowReason ?? ""),
                  testId: "container-move",
                  disabled: !canWrite,
                  onClick: () => setMoveContainerId(activeContainer.id),
                })}
                {actionRow({
                  icon: "layers",
                  title: "新建小盒",
                  caption: canWrite
                    ? "在这个收纳盒里再分出一个分类小盒"
                    : (writeRowReason ?? ""),
                  testId: "container-new-child",
                  disabled: !canWrite,
                  onClick: () =>
                    openContainerEditor(activeContainer.cellKey, activeContainer.id),
                })}
              </div>
            </SheetSection>

            <SheetSection title="危险区" testId="container-danger">
              <SettingsRow
                density="compact"
                label={`删除${kindLabel}`}
                testId="container-danger-delete"
                description={
                  canWrite
                    ? "删除后进入回收站保留 30 天；盒内物品与子盒的去向在确认时选择"
                    : "只读成员不能删除收纳盒"
                }
                control={
                  <LinkButton
                    tone="danger"
                    testId="container-delete"
                    disabled={!canWrite}
                    onClick={() => setDeleteOpen(true)}
                  >
                    删除
                  </LinkButton>
                }
              />
            </SheetSection>
          </Stack>
        )}
      </Sheet>

      {activeContainer && (
        <Sheet
          open={capacityOpen}
          onClose={() => setCapacityOpen(false)}
          title="调整容量"
          subtitle={`${activeContainer.name} · 类型默认 ${typeDefaultPoints} 件位`}
          testId="container-capacity-sheet"
          detent="medium"
          footer={
            <ActionBar
              primary={{
                label: "保存容量",
                onClick: () => void saveCapacity(),
                busy: capacityBusy,
                busyLabel: "保存中…",
                disabled: !canWrite,
                testId: "container-capacity-save",
              }}
              secondary={{
                label: "取消",
                onClick: () => setCapacityOpen(false),
                testId: "container-capacity-cancel",
              }}
              notice={capacityError}
            />
          }
        >
          <Stack gap="section">
            <SheetSection title="件位容量" aside="0–999">
              <Stack gap="group">
                <FormField
                  label="容量"
                  htmlFor="container-capacity-field"
                  hint="输入 0 或点「恢复默认」都会回到类型默认容量。"
                >
                  <NumberStepper
                    id="container-capacity-field"
                    value={capacityDraft}
                    min={CAPACITY_MIN}
                    max={CAPACITY_MAX}
                    label="容量件位"
                    unit="件位"
                    testId="container-capacity-input"
                    disabled={!canWrite || capacityBusy}
                    onChange={setCapacityDraft}
                  />
                </FormField>
                <SettingsRow
                  density="compact"
                  label="类型默认"
                  value={`${typeDefaultPoints} 件位`}
                  description={
                    configuredCapacity ? "恢复后使用类型的默认容量。" : "当前就在使用类型默认容量。"
                  }
                  control={
                    <LinkButton
                      testId="container-capacity-reset"
                      disabled={!canWrite || capacityBusy || configuredCapacity === null}
                      onClick={() => void restoreDefaultCapacity()}
                    >
                      恢复默认
                    </LinkButton>
                  }
                />
              </Stack>
            </SheetSection>
          </Stack>
        </Sheet>
      )}

      {activeContainer && (
        <ConfirmFlow
          open={deleteOpen}
          title={`删除${containerKindLabel(activeContainer.kind)}「${activeContainer.name}」？`}
          confirmLabel="删除收纳盒"
          cancelLabel="保留收纳盒"
          tone="danger"
          testId="container-delete-confirm"
          portalTarget=".app"
          description={
            <Stack gap="group">
              <SheetSection title="内容物去向">
                <Stack gap="field">
                  {deleteOptions.map((option) => (
                    <Radio
                      key={option.value}
                      name="container-delete-strategy"
                      label={option.label}
                      hint={option.description}
                      checked={deleteStrategy === option.value}
                      testId={`container-delete-strategy-${option.value}`}
                      onChange={() => setDeleteStrategy(option.value)}
                    />
                  ))}
                </Stack>
              </SheetSection>
              <p className="inline-hint" data-testid="container-delete-confirm-text">
                {deleteConfirmText}
              </p>
            </Stack>
          }
          onConfirm={confirmDelete}
          onClose={() => setDeleteOpen(false)}
        />
      )}
    </>
  );
}
