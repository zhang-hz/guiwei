/**
 * 物品模型绑定选择器：从可见模型目录选择当前发布版本并绑定到物品。
 *
 * 职责：列出系统目录 + 本家庭目录的当前发布模型（只读目录投影），用户显式选择后才发起绑定；
 * 同时提供「解除绑定」（不删除物品，历史绑定保留在物品历史事件中）。
 *
 * 边界：不自动绑定、不推荐、不展示草稿或非当前 revision；不做写操作编排（由
 * `useItemModel` 控制器提供 `bindTo`/`unbind`）。
 *
 * 依赖方向：features/item 的查询与视图模型、共享原语（StatePanel/RowButton/Button）；
 * 不依赖页面。
 *
 * 关键不变量：绑定目标只能是模型当前发布 revision；同一当前绑定重复选择不重复提交。
 */
import { Badge } from "../../../components/layout";
import { StatePanel } from "../../../components/layout/StatePanel";
import { Button } from "../../../components/ui";
import { RowButton } from "../../../components/ui/RowButton";
import styles from "./ModelBindingPanel.module.css";
import { useBindableModelsQuery } from "../queries";

/** 绑定选择器属性。 */
export interface ModelBindingSheetProps {
  /** 当前绑定模型 id（用于标记「当前绑定」）。 */
  readonly currentModelId: string | null;
  /** 当前绑定 revision 摘要。 */
  readonly currentRevisionDigest: string | null;
  readonly busy: boolean;
  readonly online: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onBind: (modelId: string, revisionDigest: string) => void;
  readonly onUnbind: () => void;
  /** 返回按钮文案；默认「返回设置」，添加页预选用「取消」。 */
  readonly backLabel?: string;
  /** 已选标记文案；默认「当前绑定」，添加页预选用「已选择」。 */
  readonly selectedLabel?: string;
  /** 解除/清除关联按钮文案；默认「解除绑定」，添加页预选用「不关联模型」。 */
  readonly unbindLabel?: string;
}

/** 模型绑定选择器（在模型管理 Sheet 内切换视图渲染）。 */
export function ModelBindingPanel({
  currentModelId,
  currentRevisionDigest,
  busy,
  online,
  error,
  onClose,
  onBind,
  onUnbind,
  backLabel = "返回设置",
  selectedLabel = "当前绑定",
  unbindLabel = "解除绑定",
}: ModelBindingSheetProps) {
  const query = useBindableModelsQuery(true);
  const items = query.data?.items ?? [];
  return (
    <div data-testid="item-model-binding-panel">
      <p className="t-caption" data-testid="item-model-binding-note">
        选择后，物品详情会显示这个模型的 3D 外观；之后可随时更换。
      </p>
      {query.isLoading ? (
        <StatePanel kind="loading" icon="cube" title="正在读取模型目录" silent />
      ) : query.isError ? (
        <StatePanel
          kind="error"
          icon="shield"
          title="模型目录读取失败"
          description="可以重试；不影响当前绑定。"
          actionLabel="重试"
          onAction={() => void query.refetch()}
        />
      ) : items.length === 0 ? (
        <StatePanel
          kind="empty"
          icon="cube"
          title="没有可绑定的已发布模型"
          description="家庭模型发布后会出现在这里；也可以返回生成新模型。"
        />
      ) : (
        <div className={styles.list}>
          {items.map((entry) => {
            const digest = entry.currentRevision.contentDigest;
            const selected =
              currentModelId === entry.id && currentRevisionDigest === digest;
            return (
              <RowButton
                key={entry.id}
                layout="list"
                pressed={selected}
                disabled={busy || !online || selected}
                ariaLabel={`选择模型 ${entry.name}${selected ? `（${selectedLabel}）` : ""}`}
                testId={`item-model-binding-${entry.id}`}
                onClick={() => onBind(entry.id, digest)}
              >
                <span className={styles.rowThumb}>
                  {entry.coverUrl !== null ? (
                    <img src={entry.coverUrl} alt="" loading="lazy" />
                  ) : (
                    <span className={styles.rowThumbFallback} aria-hidden="true" />
                  )}
                </span>
                <span className="list-row__body">
                  <span className="list-row__title" title={entry.name}>
                    {entry.name}
                  </span>
                  <span className="list-row__caption">
                    {entry.scope === "system" ? "系统模型" : "家庭模型"}
                  </span>
                </span>
                {selected && <Badge tone="success">{selectedLabel}</Badge>}
              </RowButton>
            );
          })}
        </div>
      )}
      {(error !== null || !online) && (
        <p className="t-caption" role="alert" data-testid="item-model-binding-error">
          {!online ? "当前离线，绑定模型需要联网" : error}
        </p>
      )}
      <div className="model-edit__actions">
        <Button variant="ghost" size="sm" testId="item-model-binding-back" onClick={onClose}>
          {backLabel}
        </Button>
        {currentModelId !== null && (
          <Button
            variant="danger"
            size="sm"
            testId="item-model-unbind"
            disabled={busy || !online}
            onClick={onUnbind}
          >
            {unbindLabel}
          </Button>
        )}
      </div>
    </div>
  );
}
