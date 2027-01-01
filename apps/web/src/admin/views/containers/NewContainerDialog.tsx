/**
 * 管理台「新建收纳盒」对话框。
 *
 * 数据：柜子列表由视图传入；选中柜子后按需读取该柜体的场景摘要（格位 key / 容量 / 计数），
 * 不预载全量位置树，也不复制客户端柜体页的场景适配。
 * 写：canonical `features/cabinet/mutations` 创建 mutation，请求由共享
 * `containerDraftFromEditor` + `createContainerRequestFromDraft` 组装；容量只展示、不裁决。
 */
import { useMemo, useState } from "react";
import type {
  CabinetDTO,
  ContainerDTO,
  CreateContainerResponse,
} from "@guiwei/shared";
import { Button } from "../../../components/ui/Button";

import { Icon } from "../../../lib/icons";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { FormField } from "../../../components/layout/FormField";
import { readableCellLabel } from "../../../features/catalog/location-label";
import { describeAdminError } from "../../../features/admin/model";
import {
  useCreateContainerMutation,
} from "../../../features/cabinet/mutations";
import {
  containerDraftFromEditor,
  createContainerRequestFromDraft,
} from "../../../features/cabinet/container-draft";
import { columnsFromContainer } from "../../../features/container/layout";
import { useCabinetSceneSummaryQuery } from "../../../features/cabinet/scene/queries";
import {
  ContainerEditorFields,
} from "../../../features/cabinet/components/ContainerEditorFields";
import type { ContainerEditorValues } from "../../../features/cabinet/container-draft";
import styles from "../../../components/screens/AdminContainers.module.css";

/** 与客户端新建 Sheet 一致的默认字段。 */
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

export interface NewContainerDialogProps {
  open: boolean;
  cabinets: readonly CabinetDTO[];
  /** 从当前柜子筛选带入；缺省时要求用户选择。 */
  initialCabinetId?: string;
  online: boolean;
  onClose: () => void;
  onCreated: (response: CreateContainerResponse, container: ContainerDTO) => void;
  /** 没有柜子时去柜子视图新建。 */
  onGoCabinets: () => void;
}

/** 对话框主体（仅在打开时挂载，避免关闭状态多发查询）。 */
function NewContainerDialogBody({
  cabinets,
  initialCabinetId,
  online,
  onClose,
  onCreated,
  onGoCabinets,
}: Omit<NewContainerDialogProps, "open">) {
  const [cabinetId, setCabinetId] = useState(
    initialCabinetId && cabinets.some((cabinet) => cabinet.id === initialCabinetId)
      ? initialCabinetId
      : "",
  );
  const [cellKey, setCellKey] = useState("");
  const [values, setValues] = useState<ContainerEditorValues>(emptyValues);
  const [error, setError] = useState<string | null>(null);
  const scene = useCabinetSceneSummaryQuery(cabinetId || undefined);
  const create = useCreateContainerMutation(cabinetId);

  const cells = useMemo(
    () =>
      (scene.data?.cells ?? []).map((cell) => ({
        key: cell.key,
        label: readableCellLabel(undefined, cell.key, cell.kind),
        itemCount: cell.itemCount,
        containerCount: cell.containerCount,
        capacity: cell.capacity,
      })),
    [scene.data],
  );
  const picked = cells.find((cell) => cell.key === cellKey) ?? null;
  const cabinet = cabinets.find((entry) => entry.id === cabinetId) ?? null;

  const submit = async () => {
    if (!picked || !cabinetId || !online) return;
    setError(null);
    const draft = containerDraftFromEditor({
      cellKey: picked.key,
      kind: values.kind,
      name: values.name,
      color: values.color,
      parentContainerId: null,
      stack: values.stack,
      siblingCount: picked.containerCount,
      columns: values.columns,
      capacity: values.capacity,
    });
    try {
      const response = await create.mutateAsync({
        cellKey: picked.key,
        input: createContainerRequestFromDraft(draft),
      });
      onCreated(response, response.container);
      onClose();
    } catch (cause) {
      setError(describeAdminError(cause));
    }
  };

  return (
    <DesktopDialog
      open
      size="lg"
      title="新建收纳盒"
      subtitle={
        cabinet
          ? `${cabinet.name} · ${picked ? picked.label : "选择格位"}`
          : "选择柜子与格位；创建后收纳盒立即出现在柜体场景与列表"
      }
      onClose={onClose}
      testId="admin-new-container-dialog"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} testId="admin-dialog-cancel">
            取消
          </Button>
          <Button variant="primary" size="sm" disabled={!picked || !online || create.isPending} onClick={() => void submit()} testId="admin-dialog-submit">
            {create.isPending ? "正在创建…" : "创建收纳盒"}
          </Button>
        </>
      }
    >
      <div className="con-create" data-testid="admin-new-container-form">
        {cabinets.length === 0 ? (
          <div className={`con-create__empty ${styles.createEmpty}`} role="status">
            <p>还没有可用的柜子。收纳盒必须放在柜体格位里，请先新建柜子。</p>
            <Button variant="primary" size="sm" onClick={onGoCabinets} testId="admin-new-container-go-cabinets">
              去柜子视图
            </Button>
          </div>
        ) : (
          <>
            <div className="con-create__grid">
              <FormField label="柜子" htmlFor="admin-new-container-cabinet">
                <select
                  id="admin-new-container-cabinet"
                  className="adm-input"
                  value={cabinetId}
                  data-testid="admin-new-container-cabinet"
                  onChange={(event) => {
                    setCabinetId(event.target.value);
                    setCellKey("");
                    setError(null);
                  }}
                >
                  <option value="">选择柜子…</option>
                  {cabinets.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </FormField>

              <FormField
                label="格位"
                htmlFor="admin-new-container-cell"
                hint={
                  !cabinetId
                    ? "先选择柜子"
                    : scene.isPending
                      ? "正在读取格位…"
                      : scene.isError
                        ? "格位读取失败，可重试"
                        : cells.length === 0
                          ? "这个柜子还没有格位"
                          : undefined
                }
              >
                <select
                  id="admin-new-container-cell"
                  className="adm-input"
                  value={cellKey}
                  disabled={!cabinetId || scene.isPending || cells.length === 0}
                  data-testid="admin-new-container-cell"
                  onChange={(event) => {
                    setCellKey(event.target.value);
                    setError(null);
                  }}
                >
                  <option value="">选择格位…</option>
                  {cells.map((cell) => (
                    <option key={cell.key} value={cell.key}>
                      {cell.label}（{cell.itemCount} 件 · {cell.containerCount} 盒）
                    </option>
                  ))}
                </select>
              </FormField>
            </div>

            {scene.isError && (
              <div className={`con-create__status ${styles.createStatus}`} role="alert" data-testid="admin-new-container-cells-error">
                <span>{describeAdminError(scene.error)}</span>
                <Button variant="ghost" size="sm" onClick={() => void scene.refetch()}>
                  重试
                </Button>
              </div>
            )}

            {picked && (
              <div className={`con-create__capacity ${styles.createCapacity}`} data-testid="admin-new-container-cell-capacity">
                <strong>{picked.label}</strong>
                <span>
                  {picked.capacity.usedPoints}/{picked.capacity.capacityPoints} 件位 ·{" "}
                  {picked.containerCount} 个收纳盒
                  {picked.capacity.over > 0 ? " · 已超出配置容量（仅提示）" : ""}
                </span>
              </div>
            )}

            {!online && (
              <p className={`con-create__hint ${styles.createHint}`} role="status" data-testid="admin-new-container-offline">
                离线时只能查看，联网后才能创建收纳盒。
              </p>
            )}

            {picked && (
              <ContainerEditorFields
                value={values}
                onChange={(patch) => setValues((current) => ({ ...current, ...patch }))}
                testIdPrefix="admin-new-container"
                layoutVariant="desktop"
              />
            )}

            {!picked && cabinetId && !scene.isPending && !scene.isError && (
              <p className={`con-create__hint ${styles.createHint}`}>
                <Icon name="layers" size={14} strokeWidth={1.9} />
                选择格位后会显示名称、类型、容量与内部隔板。
              </p>
            )}

            {error && (
              <p className={styles.createError} role="alert" data-testid="admin-feedback">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </DesktopDialog>
  );
}

/** 管理台新建收纳盒对话框。 */
export function NewContainerDialog({ open, ...props }: NewContainerDialogProps) {
  if (!open) return null;
  return <NewContainerDialogBody {...props} />;
}
