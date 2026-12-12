/**
 * 新建收纳盒 Sheet。
 *
 * 自 `screens/CabinetScreen.tsx` 拆分的页面子组件；状态与回调由页面以 `CabinetScreenState` 注入，
 * 组件只负责渲染与转发事件，不持有柜体业务规则。字段本体复用 `ContainerEditorFields`，
 * 与格位快捷入口、管理台新建对话框保持同一套表单与校验语义。
 */
import { Icon } from "../../../lib/icons";
import { Stack } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import { Button } from "../../../components/ui";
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
    <>
      {/* 新建收纳盒 */}
      <Sheet
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editorParentId ? "新建小盒" : "新建收纳盒"}
        subtitle={editorCell ? `放在 ${editorCell.label}` : ""}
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
            showStack={!editorParentId}
            testIdPrefix="new-container"
          />

          <Stack gap="field">
            {!canWrite && (
              <div className="container-tip">只读成员不能创建收纳盒。</div>
            )}
            <Button
              variant="primary"
              block
              testId="new-container-create"
              disabled={!canWrite}
              onClick={() => void createContainer()}
            >
              <Icon name="check" size={16} strokeWidth={2.4} />
              创建收纳盒
            </Button>
          </Stack>
        </Stack>
      </Sheet>
    </>
  );
}
