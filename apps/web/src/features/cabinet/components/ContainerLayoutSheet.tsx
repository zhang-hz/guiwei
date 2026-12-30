/**
 * 收纳盒内部隔板编辑 Sheet。
 *
 * 自 `screens/CabinetScreen.tsx` 拆分的页面子组件；状态与回调由页面以 `CabinetScreenState` 注入，
 * 组件只负责渲染与转发事件，不持有柜体业务规则。
 *
 * 视觉：隔板编辑器自带几何；提交主操作放 Sheet footer 的共享 `ActionBar`。
 */
import { ContainerLayoutDesigner } from "../../container/ContainerLayoutDesigner";
import { ActionBar, Sheet, Stack } from "../../../components/layout";
import type { CabinetScreenState } from "../useCabinetScreenState";

export function ContainerLayoutSheet({ state }: { state: CabinetScreenState }) {
  const {
    canWrite,
    allContainers,
    layoutEditorContainerId,
    setLayoutEditorContainerId,
    layoutColumns,
    setLayoutColumns,
    saveContainerLayout,
  } = state;
  return (
    <>
      {/* 收纳盒内部隔板编辑 */}
      <Sheet
        open={Boolean(layoutEditorContainerId)}
        onClose={() => setLayoutEditorContainerId(null)}
        title="编辑内部分隔"
        subtitle={
          allContainers.find((container) => container.id === layoutEditorContainerId)?.name ?? ""
        }
        footer={
          <ActionBar
            variant="pinned"
            primary={{
              label: "保存内部隔板",
              icon: "check",
              disabled: !canWrite,
              onClick: () => void saveContainerLayout(),
            }}
          />
        }
      >
        <Stack gap="group" data-testid="container-layout-sheet">
          <ContainerLayoutDesigner
            columns={layoutColumns}
            onChange={setLayoutColumns}
          />
        </Stack>
      </Sheet>
    </>
  );
}
