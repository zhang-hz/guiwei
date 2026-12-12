/**
 * 收纳盒内部隔板编辑 Sheet。
 *
 * 自 `screens/CabinetScreen.tsx` 拆分的页面子组件；状态与回调由页面以 `CabinetScreenState` 注入，
 * 组件只负责渲染与转发事件，不持有柜体业务规则。
 *
 * 视觉：隔板编辑器自带几何；内容节奏由共享 `Stack`（编辑器与保存按钮 16）提供，
 * 本文件不声明 margin/gap。
 */
import { ContainerLayoutDesigner } from "../../container/ContainerLayoutDesigner";
import { Icon } from "../../../lib/icons";
import { Stack } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import { Button } from "../../../components/ui";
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
      >
        <Stack gap="group" data-testid="container-layout-sheet">
          <ContainerLayoutDesigner
            columns={layoutColumns}
            onChange={setLayoutColumns}
          />
          <Button
            variant="primary"
            block
            disabled={!canWrite}
            onClick={() => void saveContainerLayout()}
          >
            <Icon name="check" size={15} strokeWidth={2.2} />
            保存内部隔板
          </Button>
        </Stack>
      </Sheet>
    </>
  );
}
