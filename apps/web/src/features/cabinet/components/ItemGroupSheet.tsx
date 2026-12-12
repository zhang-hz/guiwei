/**
 * 同格位物品集合 Sheet：逐件查看与拆分。
 *
 * 自 `screens/CabinetScreen.tsx` 拆分的页面子组件；状态与回调由页面以 `CabinetScreenState` 注入，
 * 组件只负责渲染与转发事件，不持有柜体业务规则。
 *
 * 内容节奏由共享 `Stack` 提供：区块之间 24、卡片/列表与操作行之间 16、列表内行距 4；
 * 本文件不声明 margin/gap。
 */
import { Icon } from "../../../lib/icons";
import { Stack } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import { Button } from "../../../components/ui";
import shared from "../../../components/surfaces/cabinet/CabinetSheets.module.css";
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
          <Stack gap="group" data-testid="item-group-sheet">
            <Stack
              direction="horizontal"
              gap="field"
              align="center"
              className={shared.collectionCard}
            >
              <span className={shared.collectionCardIcon}>
                <Icon name="layers" size={18} strokeWidth={1.9} />
              </span>
              <Stack as="span" gap="tight" className={shared.collectionCardBody}>
                <span className={shared.collectionCardTitle}>集合内容</span>
                <span className={shared.collectionCardCaption}>
                  3D 中会以叠放显示；可以逐件查看，或拆成独立物品分别管理。
                </span>
              </Stack>
            </Stack>
            <Stack gap="tight" className={shared.collectionList}>
              {Array.from({ length: Math.min(20, Math.round(collectionItem.quantity)) }).map(
                (_, index) => (
                  <Stack
                    key={index}
                    direction="horizontal"
                    gap="field"
                    align="center"
                    className={shared.collectionRow}
                  >
                    <span className={shared.collectionRowIndex}>{index + 1}</span>
                    <span className={shared.collectionRowName}>
                      {collectionItem.name} · 第 {index + 1} 件
                    </span>
                    <span className={shared.collectionRowStatus}>在柜子里</span>
                  </Stack>
                ),
              )}
            </Stack>
            {!canWrite && (
              <div className="container-tip">只读成员可以查看，拆分为独立物品需要编辑权限。</div>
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
              <button
                className="btn btn--tint btn--sm"
                onClick={() => navigate(`/items/${collectionItem.id}`)}
              >
                进入物品详情
              </button>
            </Stack>
          </Stack>
        )}
      </Sheet>
    </>
  );
}
