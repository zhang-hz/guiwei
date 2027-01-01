/**
 * 顶层「新建收纳盒」Sheet：位置选择与字段表单在同一个界面内完成。
 *
 * 使用场景：柜体页 HUD 的「添加收纳盒」、空间页柜子卡的快捷入口，以及格位详情的
 * 「新建收纳盒」入口。位置使用共享 `FormField` + `SelectField` 从当前柜体格位中选择，
 * 默认选中带入格位或唯一格位；字段本体复用 `ContainerEditorFields`，请求组装走
 * `createContainerRequestFromDraft`，不复制柜体页的创建规则。容量只展示，权限/离线
 * 只禁用提交并给出原因。
 *
 * 视觉：所有状态使用共享 `StatePanel` / `Banner`，提交主操作放 Sheet footer 的 `ActionBar`；
 * 本组件不声明私有视觉类与内联样式。
 */
import { useState } from "react";
import type { CreateContainerResponse } from "@guiwei/shared";

import {
  ActionBar,
  Banner,
  FormField,
  SelectField,
  Sheet,
  Stack,
  StatePanel,
} from "../../../components/layout";
import { useApp } from "../../../store";
import { describeCabinetWriteError } from "../scene/view-model";
import { useCreateContainerMutation } from "../mutations";
import {
  containerDraftFromEditor,
  createContainerRequestFromDraft,
} from "../container-draft";
import { columnsFromContainer } from "../../container/layout";
import {
  ContainerEditorFields,
} from "./ContainerEditorFields";
import type { ContainerEditorValues } from "../container-draft";

/** 顶层新建收纳盒可选的格位。 */
export interface ContainerCellChoice {
  key: string;
  label: string;
  /** 格位内顶层收纳盒数；新盒的列序接在已有盒之后。 */
  containerCount?: number;
  itemCount?: number;
}

/** 默认表单值；与柜体页新建 Sheet 的初始值一致。 */
function emptyValues(): ContainerEditorValues {
  return {
    name: "新收纳盒",
    kind: "box",
    color: "#C9B6A0",
    stack: 1,
    capacity: "",
    columns: columnsFromContainer(undefined),
  };
}

export interface CreateContainerSheetProps {
  open: boolean;
  cabinetId: string;
  cabinetName: string;
  cells: readonly ContainerCellChoice[];
  /** 从格位详情/柜体选中格位进入时默认选中该格位。 */
  initialCellKey?: string | null;
  canWrite: boolean;
  online: boolean;
  /** 格位摘要仍在加载（空间页按需读取柜体摘要时出现）。 */
  cellsLoading?: boolean;
  /** 格位摘要读取失败的可读原因。 */
  cellsError?: string | null;
  onRetryCells?: () => void;
  onClose: () => void;
  /** 创建成功回调；组件随后自行关闭。 */
  onCreated?: (response: CreateContainerResponse) => void;
}

export function CreateContainerSheet(props: CreateContainerSheetProps) {
  if (!props.open) return null;
  // 每次打开（或切换柜子）重新挂载，默认值与格位选择自然重置，不需要 effect 回写 state。
  return <CreateContainerSheetBody key={props.cabinetId} {...props} />;
}

function CreateContainerSheetBody({
  cabinetId,
  cabinetName,
  cells,
  initialCellKey,
  canWrite,
  online,
  cellsLoading = false,
  cellsError = null,
  onRetryCells,
  onClose,
  onCreated,
}: CreateContainerSheetProps) {
  const showToast = useApp((state) => state.showToast);
  const create = useCreateContainerMutation(cabinetId);
  /** 用户显式选择的格位；未选择时按初始格位/唯一格位推导。 */
  const [cellChoice, setCellChoice] = useState<string | null>(null);
  const [values, setValues] = useState<ContainerEditorValues>(emptyValues);
  const [error, setError] = useState<string | null>(null);

  const derivedCellKey =
    cellChoice && cells.some((cell) => cell.key === cellChoice)
      ? cellChoice
      : initialCellKey && cells.some((cell) => cell.key === initialCellKey)
        ? initialCellKey
        : cells.length === 1
          ? (cells[0]?.key ?? null)
          : null;
  const pickedCell = derivedCellKey
    ? (cells.find((cell) => cell.key === derivedCellKey) ?? null)
    : null;

  const cellOptions = cells.map((cell) => ({
    value: cell.key,
    label: cell.label,
    hint: `${cell.itemCount ?? 0} 件物品 · ${cell.containerCount ?? 0} 个收纳盒`,
  }));

  const submit = async () => {
    if (!pickedCell || !canWrite || !online || create.isPending) return;
    setError(null);
    const draft = containerDraftFromEditor({
      cellKey: pickedCell.key,
      kind: values.kind,
      name: values.name,
      color: values.color,
      parentContainerId: null,
      stack: values.stack,
      siblingCount: pickedCell.containerCount ?? 0,
      columns: values.columns,
      capacity: values.capacity,
    });
    try {
      const response = await create.mutateAsync({
        cellKey: pickedCell.key,
        input: createContainerRequestFromDraft(draft),
      });
      showToast(`已创建「${draft.name}」`);
      onCreated?.(response);
      onClose();
    } catch (cause) {
      setError(describeCabinetWriteError(cause));
    }
  };

  const title = "新建收纳盒";
  const subtitle = pickedCell
    ? `${cabinetName} · ${pickedCell.label}`
    : cabinetName
      ? `${cabinetName} · 选择格位`
      : "选择格位";
  const formVisible =
    !cellsError && !(cellsLoading && cells.length === 0) && cells.length > 0;

  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      detent="large"
      footer={
        formVisible ? (
          <ActionBar
            variant="pinned"
            primary={{
              label: "创建收纳盒",
              busy: create.isPending,
              busyLabel: "正在创建…",
              icon: "check",
              disabled: !canWrite || !online || !pickedCell,
              testId: "create-container-submit",
              onClick: () => void submit(),
            }}
          />
        ) : undefined
      }
    >
      <Stack gap="section" data-testid="create-container-sheet">
        {cellsError ? (
          <StatePanel
            kind="error"
            icon="box"
            title="格位读取失败"
            description={cellsError}
            actionLabel={onRetryCells ? "重试" : undefined}
            onAction={onRetryCells}
            testId="create-container-cells-error"
          />
        ) : cellsLoading && cells.length === 0 ? (
          <StatePanel
            kind="loading"
            icon="clock"
            title="正在读取格位…"
            testId="create-container-cells-loading"
          />
        ) : cells.length === 0 ? (
          <StatePanel
            kind="empty"
            icon="layers"
            title="这个柜子还没有可用的格位"
            description="先在柜体设置里调整结构。"
            testId="create-container-cells-empty"
          />
        ) : (
          <>
            <FormField
              label="位置"
              htmlFor="create-container-cell"
              hint="新收纳盒会创建在所选格位的顶层；选项显示该格位的物品与收纳盒数量。"
            >
              <SelectField
                id="create-container-cell"
                value={pickedCell?.key ?? ""}
                options={cellOptions}
                label="位置"
                placeholder="选择格位"
                emptyText="没有匹配的格位"
                testId="create-container-cell"
                onChange={(key) => setCellChoice(key)}
              />
            </FormField>

            <ContainerEditorFields
              value={values}
              onChange={(patch) => setValues((current) => ({ ...current, ...patch }))}
            />

            {!canWrite && (
              <Banner
                icon="lock"
                title="只读"
                caption="只读成员不能创建收纳盒。"
                role="note"
                testId="create-container-readonly"
              />
            )}
            {!online && (
              <Banner
                icon="globe"
                title="离线"
                caption="离线时只能查看，联网后才能创建收纳盒。"
                role="status"
                testId="create-container-offline"
              />
            )}
            {error && (
              <Banner
                icon="box"
                title="创建失败"
                caption={error}
                role="alert"
                testId="create-container-error"
              />
            )}
          </>
        )}
      </Stack>
    </Sheet>
  );
}
