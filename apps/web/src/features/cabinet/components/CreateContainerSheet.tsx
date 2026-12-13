/**
 * 新建收纳盒快捷 Sheet：先选格位，再填同一个表单。
 *
 * 使用场景：柜体页 HUD 的「添加收纳盒」与空间页柜子卡的快捷入口。组件只负责
 * 选择格位、渲染 `ContainerEditorFields` 与提交 canonical 创建 mutation；
 * 字段映射走 `containerDraftFromEditor`，请求组装走 `createContainerRequestFromDraft`，
 * 不复制柜体页的创建规则。容量只展示，权限/离线只禁用提交并给出原因。
 */
import { useState } from "react";
import type { CreateContainerResponse } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { Stack } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import { Button } from "../../../components/ui";
import shared from "../../../components/surfaces/cabinet/CabinetSheets.module.css";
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
  type ContainerEditorValues,
} from "./ContainerEditorFields";

/** 快捷入口可选的格位。 */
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
  /** 从格位详情/柜体选中格位进入时直接跳过选格位步骤。 */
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
  /**
   * 格位选择：
   * - `undefined` = 用户还没选，按初始格位/唯一格位推导；
   * - `null` = 用户点了「更换格位」，强制回到选择列表；
   * - `string` = 用户显式选择的格位。
   */
  const [cellChoice, setCellChoice] = useState<string | null | undefined>(undefined);
  const [values, setValues] = useState<ContainerEditorValues>(emptyValues);
  const [error, setError] = useState<string | null>(null);

  const derivedCellKey = (() => {
    if (cellChoice === null) return null;
    if (cellChoice && cells.some((cell) => cell.key === cellChoice)) return cellChoice;
    if (initialCellKey && cells.some((cell) => cell.key === initialCellKey)) {
      return initialCellKey;
    }
    return cells.length === 1 ? (cells[0]?.key ?? null) : null;
  })();
  const pickedCell = derivedCellKey
    ? (cells.find((cell) => cell.key === derivedCellKey) ?? null)
    : null;

  const submit = async () => {
    if (!pickedCell || !canWrite || !online) return;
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

  return (
    <Sheet open onClose={onClose} title={title} subtitle={subtitle} detent="large">
      <Stack gap="section" data-testid="create-container-sheet">
        {cellsError ? (
          <div
            className={`container-tip ${shared.tipWarn}`}
            role="alert"
            data-testid="create-container-cells-error"
          >
            {cellsError}
            {onRetryCells && (
              <Button size="sm" variant="ghost" onClick={onRetryCells}>
                重试
              </Button>
            )}
          </div>
        ) : cellsLoading && cells.length === 0 ? (
          <p className="container-tip" role="status" data-testid="create-container-cells-loading">
            正在读取格位…
          </p>
        ) : cells.length === 0 ? (
          <Stack
            gap="field"
            align="center"
            className={shared.cellEmpty}
            data-testid="create-container-cells-empty"
          >
            <Icon name="layers" size={24} strokeWidth={1.6} />
            <span>这个柜子还没有可用的格位，先在柜体设置里调整结构。</span>
          </Stack>
        ) : !pickedCell ? (
          <div className="list-group" data-testid="create-container-cell-picker">
            {cells.map((cell) => (
              <button
                key={cell.key}
                type="button"
                className="list-row list-row--tap"
                data-testid={`create-container-cell-${cell.key}`}
                onClick={() => setCellChoice(cell.key)}
              >
                <span className="list-row__icon">
                  <Icon name="layers" size={16} strokeWidth={1.9} />
                </span>
                <span className="list-row__body">
                  <span className="list-row__title">{cell.label}</span>
                  <span className="list-row__caption">
                    {cell.itemCount ?? 0} 件物品 · {cell.containerCount ?? 0} 个收纳盒
                  </span>
                </span>
                <span className="list-row__chevron">
                  <Icon name="chevronRight" size={16} strokeWidth={2} />
                </span>
              </button>
            ))}
          </div>
        ) : (
          <>
            <Stack
              direction="horizontal"
              gap="field"
              align="center"
              justify="between"
              className={shared.containerPickedCell}
              data-testid="create-container-picked-cell"
            >
              <Stack as="span" gap="tight" className={shared.containerPickedBody}>
                <span className={shared.containerPickedLabel}>位置</span>
                <span className={shared.containerPickedValue}>
                  {pickedCell.label} · {pickedCell.containerCount ?? 0} 个收纳盒
                </span>
              </Stack>
              {cells.length > 1 && (
                <button
                  type="button"
                  className={shared.sheetSectionAction}
                  data-testid="create-container-change-cell"
                  onClick={() => setCellChoice(null)}
                >
                  更换格位
                </button>
              )}
            </Stack>

            <ContainerEditorFields
              value={values}
              onChange={(patch) => setValues((current) => ({ ...current, ...patch }))}
            />

            {!canWrite && (
              <div className="container-tip" data-testid="create-container-readonly">
                只读成员不能创建收纳盒。
              </div>
            )}
            {!online && (
              <div className="container-tip" data-testid="create-container-offline">
                离线时只能查看，联网后才能创建收纳盒。
              </div>
            )}
            {error && (
              <div
                className={`container-tip ${shared.tipWarn}`}
                role="alert"
                data-testid="create-container-error"
              >
                {error}
              </div>
            )}

            <Button
              variant="primary"
              block
              testId="create-container-submit"
              disabled={!canWrite || !online || create.isPending}
              onClick={() => void submit()}
            >
              <Icon name="check" size={16} strokeWidth={2.4} />
              {create.isPending ? "正在创建…" : "创建收纳盒"}
            </Button>
          </>
        )}
      </Stack>
    </Sheet>
  );
}
