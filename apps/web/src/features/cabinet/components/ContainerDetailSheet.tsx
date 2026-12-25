/**
 * 收纳盒详情 Sheet：概览、盒内物品、标签与编码、管理与危险操作。
 *
 * 自 `screens/CabinetScreen.tsx` 拆分的页面子组件；状态与回调由页面以
 * `CabinetScreenState` 注入，组件只负责渲染与转发事件，不持有柜体业务规则。
 *
 * 信息架构（自上而下）：
 * 1. 页头：名称 +「收纳盒 · 已打开/已合上」；
 * 2. 概览：容量只读（占用/总量 + 类型默认或已配置）、位置纯文本行、叠放层行；
 *    容量配置收进独立的容量 Sheet，详情页不再内联输入框与保存按钮；
 *    容量输入的单位是输入框内后缀，FormField 标签不带单位；概览与类型默认等只读文本保留单位；
 * 3. 小盒（有嵌套时）与盒内物品：各自独立区块，标题右侧给数量；
 * 4. 标签与编码：码行（复制）+「打印/分享标签」文字动作；
 * 5. 管理：每行一个动作的列表行，不再用一排同形按钮；
 * 6. 危险区：删除收纳盒独立一行，二次确认与内容物去向由 ConfirmFlow 承担。
 *
 * 底部唯一主操作由状态决定（已合上 → 打开、已打开且可写 → 放入物品、
 * 已打开只读 → 合上）：它经 Sheet footer 的 `ActionDock` 悬浮呈现，footer 透明、
 * 按钮之外没有第二条固定操作条；其余动作只以内容区块的低层级行表达。
 *
 * 视觉：收纳盒内容块视觉在 `components/surfaces/cabinet/CabinetSheets.module.css`；
 * 内容节奏只由共享布局原语提供——区块之间 `Stack gap="section"`、区块内 `Stack gap="group"`、
 * 行内文字 `Stack gap="tight"`；本文件不声明 margin/gap/字号/分隔线，文字溢出统一用
 * `u-clamp-1` / `u-wrap` 工具类。
 */
import { useEffect, useState, type CSSProperties } from "react";

import { containerCapacity } from "@guiwei/shared/pure";

import { Icon } from "../../../lib/icons";
import { Radio } from "../../../components/fields";
import {
  ActionBar,
  ActionDock,
  FormField,
  NumberStepper,
  SettingsRow,
  Sheet,
  SheetSection,
  Stack,
  type ActionDockPrimary,
} from "../../../components/layout";
import { LinkButton, RowButton } from "../../../components/ui";
import { ConfirmFlow } from "../../../components/patterns";
import { LabelStatusRow } from "../../labels/components/LabelStatusRow";
import { stockLabel } from "../../../data/model";
import { containerKindLabel } from "../scene/adapter";
import {
  capacityOverText,
  containerDeleteConfirmText,
  containerDeleteStrategyOptions,
  type ContainerDeleteStrategy,
} from "../scene/view-model";
import shared from "../../../components/surfaces/cabinet/CabinetSheets.module.css";
import type { CabinetScreenState } from "../useCabinetScreenState";

/** 容量输入允许的件位区间（与服务端 `capacityPoints` 约束一致）。 */
const CAPACITY_MIN = 0;
const CAPACITY_MAX = 999;

/** 列表行标题 + 说明的结构；行尾统一是 chevron，不使用第二个同权动作。 */
function actionRowBody(title: string, caption: string) {
  return (
    <>
      <span className="list-row__body">
        <span className="list-row__title">{title}</span>
        <span className="list-row__caption">{caption}</span>
      </span>
      <span className="list-row__chevron" aria-hidden="true">
        <Icon name="chevronRight" size={16} strokeWidth={2} />
      </span>
    </>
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
                <Stack gap="field" data-testid="cabinet-container-capacity">
                  <SettingsRow
                    density="compact"
                    label="容量"
                    value={`已用 ${capacity.usedPoints} / ${capacityPoints} 件位`}
                    description={
                      configuredCapacity
                        ? "使用自定义容量"
                        : `类型默认容量 · ${typeDefaultPoints} 件位`
                    }
                    control={
                      <LinkButton
                        testId="container-capacity-open"
                        disabled={!canWrite}
                        onClick={openCapacitySheet}
                      >
                        调整
                      </LinkButton>
                    }
                  />
                  {/* 进度条是横向占满的附属视觉：用横向 Stack 承载，弹性的宽度语义才成立。 */}
                  <Stack direction="horizontal" gap="tight" aria-hidden="true">
                    <span className={shared.cellCapacityBar}>
                      <span
                        className={shared.cellCapacityFill}
                        style={{
                          width: `${Math.min(
                            100,
                            (capacity.usedPoints / Math.max(1, capacityPoints)) * 100,
                          )}%`,
                        }}
                      />
                    </span>
                  </Stack>
                  {overText && (
                    <div className={`container-tip ${shared.tipWarn}`} data-tone="over">
                      {overText}
                    </div>
                  )}
                </Stack>

                <SettingsRow
                  density="compact"
                  label="位置"
                  testId="container-path-row"
                  value={containerPathText}
                />

                {siblingContainers.length > 1 && activePlacement && (
                  <SettingsRow
                    density="compact"
                    label="叠放层"
                    testId="container-stack-row"
                    value={`第 ${activePlacement.layer + 1} 层 · 占 ${activePlacement.units} 列`}
                    control={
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
              </Stack>
            </SheetSection>

            {childrenContainers.length > 0 && (
              <SheetSection
                title="盒内小盒"
                aside={`${childrenContainers.length} 个`}
                testId="container-children"
              >
                <Stack gap="tight">
                  {childrenContainers.map((child) => {
                    const childOpen = openContainerIds.includes(child.id);
                    return (
                      <RowButton
                        key={child.id}
                        layout="row"
                        pressed={childOpen}
                        testId={`cabinet-child-container-${child.id}`}
                        onClick={() => toggleContainer(child.id)}
                      >
                        <span
                          className={shared.chipDot}
                          style={{ "--chip-dot-color": child.color } as CSSProperties}
                        />
                        <span className="list-row__body">
                          <span className="list-row__title u-wrap">{child.name}</span>
                          <span className="list-row__caption">
                            {childOpen ? "已打开" : "已合上"} · {child.itemCount} 件物品
                          </span>
                        </span>
                        <span className="list-row__chevron" aria-hidden="true">
                          <Icon name="chevronRight" size={16} strokeWidth={2} />
                        </span>
                      </RowButton>
                    );
                  })}
                </Stack>
              </SheetSection>
            )}

            <SheetSection
              title="盒内物品"
              aside={`${containerItems.length} 件`}
              testId="container-items"
            >
              {containerItems.length === 0 ? (
                <Stack
                  gap="field"
                  align="center"
                  className={shared.cellEmpty}
                  data-testid="container-items-empty"
                >
                  <Icon name="box" size={24} strokeWidth={1.6} />
                  <span>这个{kindLabel}还是空的</span>
                </Stack>
              ) : (
                <Stack gap="tight">
                  {containerItems.map((item) => (
                    <RowButton
                      key={item.id}
                      layout="row"
                      testId={`container-item-${item.id}`}
                      onClick={() => navigate(`/items/${item.id}`)}
                    >
                      {item.thumbUrl ? (
                        <img
                          className={shared.cellItemThumb}
                          src={item.thumbUrl}
                          alt=""
                          loading="lazy"
                          decoding="async"
                        />
                      ) : (
                        <span
                          className={`${shared.cellItemThumb} ${shared.cellItemThumbFallback}`}
                          aria-hidden="true"
                        >
                          <Icon name="box" size={24} strokeWidth={1.6} />
                        </span>
                      )}
                      <span className="list-row__body">
                        <span className="list-row__title u-wrap">{item.name}</span>
                        <span className="list-row__caption">
                          {item.category}
                          {stockLabel(item) ? ` · ${stockLabel(item)}` : ""}
                          {item.quantity > 1 ? ` · 共 ${item.quantity} 件` : ""}
                        </span>
                      </span>
                      <span className="list-row__chevron" aria-hidden="true">
                        <Icon name="chevronRight" size={16} strokeWidth={2} />
                      </span>
                    </RowButton>
                  ))}
                </Stack>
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
              <Stack gap="tight" data-testid="container-manage-actions">
                <RowButton
                  layout="row"
                  testId="container-toggle-open"
                  onClick={() => toggleContainer(activeContainer.id)}
                >
                  {actionRowBody(
                    containerIsOpen ? `合上${kindLabel}` : `打开${kindLabel}`,
                    containerIsOpen
                      ? "合上后，盒内物品不在 3D 柜体中显示"
                      : "打开后，盒内物品在 3D 柜体中显示",
                  )}
                </RowButton>
                <RowButton
                  layout="row"
                  testId="container-edit-layout"
                  disabled={!canWrite}
                  onClick={() => openContainerLayout(activeContainer)}
                >
                  {actionRowBody(
                    "编辑内部分隔",
                    canWrite ? "调整隔板，把盒内分成多个分区" : (writeRowReason ?? ""),
                  )}
                </RowButton>
                <RowButton
                  layout="row"
                  testId="container-move"
                  disabled={!canWrite}
                  onClick={() => setMoveContainerId(activeContainer.id)}
                >
                  {actionRowBody(
                    "移动位置",
                    canWrite ? "移到其他格位，或调整叠放位置" : (writeRowReason ?? ""),
                  )}
                </RowButton>
                <RowButton
                  layout="row"
                  testId="container-new-child"
                  disabled={!canWrite}
                  onClick={() =>
                    openContainerEditor(activeContainer.cellKey, activeContainer.id)
                  }
                >
                  {actionRowBody(
                    "新建小盒",
                    canWrite ? "在这个收纳盒里再分出一个分类小盒" : (writeRowReason ?? ""),
                  )}
                </RowButton>
              </Stack>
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
