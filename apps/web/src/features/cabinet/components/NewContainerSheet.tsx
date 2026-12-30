/**
 * 新建小盒 Sheet（父收纳盒内创建子盒）。
 *
 * 顶层「新建收纳盒」统一走 `CreateContainerSheet` 的位置感知创建界面；本组件只服务
 * 父盒内的子盒创建，位置固定为父盒所在格位，不展示叠放层。状态与回调由页面以
 * `CabinetScreenState` 注入，组件只负责渲染与转发事件，不持有柜体业务规则。
 *
 * 视觉：字段本体复用 `ContainerEditorFields`（共享 FieldGroup/FormField/Input/
 * ColorPicker/NumberStepper/Chip）；提交主操作放 Sheet footer 的 `ActionBar`。
 */
import { ActionBar, Sheet, Stack } from "../../../components/layout";
import { ContainerEditorFields } from "./ContainerEditorFields";
import type { CabinetScreenState } from "../useCabinetScreenState";

export function NewContainerSheet({ state }: { state: CabinetScreenState }) {
  const {
    canWrite,
    editorParentId,
    editorCell,
    editorOpen,
    setEditorOpen,
    editorName,
    setEditorName,
    editorColor,
    setEditorColor,
    editorKind,
    setEditorKind,
    editorStack,
    setEditorStack,
    editorCapacity,
    setEditorCapacity,
    editorColumns,
    setEditorColumns,
    createContainer,
  } = state;

  const patchFields = (patch: {
    name?: string;
    kind?: typeof editorKind;
    color?: string;
    stack?: number;
    capacity?: string;
    columns?: typeof editorColumns;
  }) => {
    if (patch.name !== undefined) setEditorName(patch.name);
    if (patch.kind !== undefined) setEditorKind(patch.kind);
    if (patch.color !== undefined) setEditorColor(patch.color);
    if (patch.stack !== undefined) setEditorStack(patch.stack);
    if (patch.capacity !== undefined) setEditorCapacity(patch.capacity);
    if (patch.columns !== undefined) setEditorColumns(patch.columns);
  };

  return (
    <Sheet
      open={editorOpen}
      onClose={() => setEditorOpen(false)}
      title="新建小盒"
      subtitle={editorCell ? `放在 ${editorCell.label} · 父盒内创建` : "父盒内创建"}
      footer={
        <ActionBar
          variant="pinned"
          primary={{
            label: "创建小盒",
            icon: "check",
            testId: "new-container-create",
            disabled: !canWrite || editorParentId === null,
            onClick: () => void createContainer(),
          }}
          notice={
            !canWrite
              ? "只读成员不能创建收纳盒。"
              : editorParentId === null
                ? "子盒需要在父收纳盒内创建。"
                : undefined
          }
        />
      }
    >
      <Stack gap="section">
        <ContainerEditorFields
          value={{
            name: editorName,
            kind: editorKind,
            color: editorColor,
            stack: editorStack,
            capacity: editorCapacity,
            columns: editorColumns,
          }}
          onChange={patchFields}
          showStack={false}
          testIdPrefix="new-container"
        />
      </Stack>
    </Sheet>
  );
}
