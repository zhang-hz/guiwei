/**
 * 管理台「编辑收纳盒」对话框：名称/类型/颜色/容量/内部隔板。
 *
 * 复用共享 `ContainerEditorFields` 与 `features/cabinet/container-draft` 的预填/PATCH 映射，
 * 不复制客户端表单或校验。写路径复用 canonical `usePatchContainerMutation`（`If-Match`
 * 取当前容器版本）；保存成功后由视图刷新列表/Inspector/场景，版本冲突时刷新基线版本以允许
 * 用户重新提交。离线时只能查看，提交禁用。叠放坐标与移动仍由独立入口完成。
 */
import { useState } from "react";
import type { ContainerDTO } from "@guiwei/shared";

import { Button } from "../../../components/ui/Button";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { Banner } from "../../../components/layout/Banner";
import { Stack } from "../../../components/layout";
import { isAppError } from "../../../data/http/app-error";
import { CONTAINER_KIND_LABELS, containerColumns } from "../../../features/admin/adapters";
import { describeAdminError } from "../../../features/admin/model";
import {
  containerEditPatchFromValues,
  containerEditorValuesFromSource,
  type ContainerEditorSource,
  type ContainerEditorValues,
} from "../../../features/cabinet/container-draft";
import { ContainerEditorFields } from "../../../features/cabinet/components/ContainerEditorFields";
import { usePatchContainerMutation } from "../../../features/cabinet/mutations";
import { containerEditBlockedReason } from "./container-view-model";

/** 当前容器 DTO → 编辑表单基线。 */
function sourceOf(container: ContainerDTO): ContainerEditorSource {
  return {
    name: container.name,
    kind: container.kind,
    color: container.color,
    capacityPoints: container.capacity?.capacityPoints ?? null,
    columns: containerColumns(container),
  };
}

/** 编辑收纳盒对话框属性。 */
export interface ContainerEditDialogProps {
  /** 编辑目标；版本以当前列表快照为准，冲突刷新后由调用方传入新 DTO。 */
  container: ContainerDTO;
  /** 离线时只能查看，提交禁用。 */
  online: boolean;
  /** 关闭对话框。 */
  onClose: () => void;
  /** 保存成功回调；调用方负责刷新列表/Inspector/场景并给出反馈。 */
  onSaved: (container: ContainerDTO) => void;
  /** 版本冲突后刷新最新数据的回调。 */
  onStale?: () => void;
}

/** 收纳盒编辑对话框。 */
export function ContainerEditDialog({
  container,
  online,
  onClose,
  onSaved,
  onStale,
}: ContainerEditDialogProps) {
  // 以打开时字段为比较基线，只提交用户改过的字段；版本继续取最新 DTO。
  const [source] = useState<ContainerEditorSource>(() => sourceOf(container));
  const [values, setValues] = useState<ContainerEditorValues>(() =>
    containerEditorValuesFromSource(source),
  );
  const [error, setError] = useState<string | null>(null);
  const patch = usePatchContainerMutation(container.cabinetId);
  const blocked = containerEditBlockedReason(container);

  const submit = async () => {
    if (blocked !== null || !online || patch.isPending) return;
    setError(null);
    const result = containerEditPatchFromValues(source, values);
    if (!result.patch) {
      setError(result.error ?? "没有需要保存的修改。");
      return;
    }
    try {
      const response = await patch.mutateAsync({
        containerId: container.id,
        version: container.version,
        patch: result.patch,
      });
      onSaved(response.container);
      onClose();
    } catch (cause) {
      if (
        isAppError(cause) &&
        (cause.status === 409 || cause.status === 412 || cause.code === "CONFLICT")
      ) {
        onStale?.();
      }
      setError(describeAdminError(cause));
    }
  };

  return (
    <DesktopDialog
      open
      size="lg"
      title="编辑收纳盒"
      subtitle={`${CONTAINER_KIND_LABELS[container.kind]} · ${container.name}`}
      onClose={onClose}
      testId="admin-container-edit-dialog"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} testId="admin-dialog-cancel">
            取消
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!online || patch.isPending || blocked !== null}
            onClick={() => void submit()}
            testId="admin-dialog-submit"
          >
            {patch.isPending ? "正在保存…" : "保存修改"}
          </Button>
        </>
      }
    >
      <Stack gap="section" data-testid="admin-container-edit-form">
        {blocked && (
          <p role="status" data-testid="admin-edit-container-blocked">
            {blocked}
          </p>
        )}
        {!online && (
          <Banner
            icon="globe"
            title="离线"
            caption="离线时只能查看，联网后才能编辑收纳盒。"
            role="status"
            testId="admin-edit-container-offline"
          />
        )}
        <ContainerEditorFields
          value={values}
          onChange={(next) => setValues((current) => ({ ...current, ...next }))}
          showStack={false}
          testIdPrefix="admin-edit-container"
          layoutVariant="desktop"
        />
        {error && (
          <Banner
            icon="box"
            title="保存失败"
            caption={error}
            role="alert"
            testId="admin-edit-container-error"
          />
        )}
      </Stack>
    </DesktopDialog>
  );
}
