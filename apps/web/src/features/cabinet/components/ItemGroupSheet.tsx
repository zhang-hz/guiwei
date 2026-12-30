/**
 * 同格位物品集合 Sheet：逐件查看与拆分。
 *
 * 自 `screens/CabinetScreen.tsx` 拆分的页面子组件；状态与回调由页面以 `CabinetScreenState` 注入，
 * 组件只负责渲染与转发事件，不持有柜体业务规则。
 *
 * 视觉：提示使用共享 `Banner`，逐件内容使用共享 `ListRow` + `.list-group`，
 * 动作使用共享 `Button`；本文件不声明 margin/gap、私有视觉类与内联样式。
 */
import { Icon } from "../../../lib/icons";
import { Banner, ListRow, Sheet, SheetSection, Stack } from "../../../components/layout";
import { Button } from "../../../components/ui";
import type { CabinetScreenState } from "../useCabinetScreenState";

export function ItemGroupSheet({ state }: { state: CabinetScreenState }) {
  const {
    navigate,
    canWrite,
    splitCollectionItem,
    splitPending,
    collectionItemVersion,
    collectionItemId,
    setCollectionItemId,
    collectionItem,
  } = state;
  return (
    <>
      {/* 物品集合：一摞/一组物品的逐件查看与拆分 */}
      <Sheet
        open={Boolean(collectionItemId)}
        onClose={() => setCollectionItemId(null)}
        title={collectionItem?.name ?? "物品集合"}
        subtitle={
          collectionItem
            ? `一组 ${Math.round(collectionItem.quantity)} 件 · ${collectionItem.category}`
            : ""
        }
      >
        {collectionItem && (
          <Stack gap="section" data-testid="item-group-sheet">
            <Banner
              icon="layers"
              title="集合内容"
              caption="3D 中会以叠放显示；可以逐件查看，或拆成独立物品分别管理。"
              role="note"
            />
            <SheetSection
              title="逐件内容"
              aside={`${Math.min(20, Math.round(collectionItem.quantity))} 件`}
            >
              <div className="list-group">
                {Array.from({
                  length: Math.min(20, Math.round(collectionItem.quantity)),
                }).map((_, index) => (
                  <ListRow
                    key={index}
                    leading={
                      <span className="list-row__icon" aria-hidden="true">
                        <Icon name="layers" size={16} strokeWidth={1.9} />
                      </span>
                    }
                    title={`${collectionItem.name} · 第 ${index + 1} 件`}
                    caption="在柜子里"
                  />
                ))}
              </div>
            </SheetSection>
            {!canWrite && (
              <Banner
                icon="lock"
                title="只读"
                caption="只读成员可以查看，拆分为独立物品需要编辑权限。"
                role="note"
              />
            )}
            <Stack direction="horizontal" gap="field">
              <Button
                variant="primary"
                size="sm"
                disabled={!canWrite || splitPending || collectionItemVersion === null}
                onClick={() => void splitCollectionItem()}
              >
                <Icon name="layers" size={14} strokeWidth={2} />
                {splitPending ? "正在拆分…" : "拆分为独立物品"}
              </Button>
              <Button
                variant="tint"
                size="sm"
                onClick={() => navigate(`/items/${collectionItem.id}`)}
              >
                进入物品详情
              </Button>
            </Stack>
          </Stack>
        )}
      </Sheet>
    </>
  );
}
