/**
 * 物品模型绑定选择器：从可见模型目录选择当前发布版本并绑定到物品。
 *
 * 职责：列出系统目录 + 本家庭目录的当前发布模型（只读目录投影），支持按名称/简介搜索
 * 完整可见目录，用户显式选择后才发起绑定；同时提供「解除绑定」（不删除物品，历史绑定
 * 保留在物品历史事件中）。
 *
 * 边界：不自动绑定、不推荐、不展示草稿或非当前 revision；不做写操作编排（由
 * `useItemModel` 控制器提供 `bindTo`/`unbind`）。
 *
 * 依赖方向：features/item 的查询与视图模型、共享原语（Stack/SearchField/StatePanel/
 * RowButton/Button）；不依赖页面。
 *
 * 关键不变量：绑定目标只能是模型当前发布 revision；同一当前绑定重复选择不重复提交；
 * 搜索词只影响可见候选，不改变绑定/解绑语义、当前绑定判定与 busy/online 禁用逻辑；
 * 搜索经服务端目录过滤，不在已加载的首屏候选上做客户端筛选；切换关键词期间保留上一批
 * 已加载候选，待新结果、错误或无匹配状态返回后再切换；内嵌状态面板使用紧凑密度。
 */
import { useEffect, useState } from "react";
import type { ModelCatalogItem } from "@guiwei/shared";

import { Badge, Stack } from "../../../components/layout";
import { SearchField } from "../../../components/fields";
import { StatePanel } from "../../../components/layout/StatePanel";
import { Button } from "../../../components/ui";
import { RowButton } from "../../../components/ui/RowButton";
import styles from "./ModelBindingPanel.module.css";
import { useBindableModelsQuery } from "../queries";

/** 输入停顿后再发起目录查询，避免逐键请求；查询只覆盖可见目录，不限首屏。 */
const SEARCH_DEBOUNCE_MS = 250;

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
  /**
   * 选择模型回调：除 id 与当前发布 revision 摘要外，附带所选条目的名称与作用域，
   * 供父层直接持有选择结果，无需再查一份目录缓存。
   */
  readonly onBind: (
    modelId: string,
    revisionDigest: string,
    selected: { readonly name: string; readonly scope: "system" | "family" },
  ) => void;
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
  const [keyword, setKeyword] = useState("");
  const [debouncedKeyword, setDebouncedKeyword] = useState("");
  const [previousItems, setPreviousItems] = useState<readonly ModelCatalogItem[] | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedKeyword(keyword.trim()),
      SEARCH_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [keyword]);

  const query = useBindableModelsQuery(true, debouncedKeyword);

  useEffect(() => {
    if (query.data) setPreviousItems(query.data.items);
  }, [query.data]);

  const currentItems = query.data?.items ?? [];
  const carriedItems = previousItems ?? [];
  // 后续搜索加载期间继续展示上一批可点候选，只有首次尚无任何结果时才显示加载态。
  const items = query.isLoading ? carriedItems : currentItems;
  const showLoading = query.isLoading && items.length === 0;
  const searching = debouncedKeyword.length > 0;
  return (
    <Stack gap="group" data-testid="item-model-binding-panel">
      <Stack gap="field">
        <SearchField
          label="搜索模型"
          placeholder="搜索名称或简介"
          value={keyword}
          onChange={setKeyword}
          testId="item-model-binding-search"
        />
        <p className="t-caption" data-testid="item-model-binding-note">
          选择后，物品详情会显示这个模型的 3D 外观；之后可随时更换。
        </p>
      </Stack>
      {query.isError ? (
        <StatePanel
          kind="error"
          icon="shield"
          title="模型目录读取失败"
          description="可以重试；不影响当前绑定。"
          actionLabel="重试"
          onAction={() => void query.refetch()}
          density="compact"
        />
      ) : showLoading ? (
        <StatePanel
          kind="loading"
          icon="cube"
          title="正在读取模型目录"
          silent
          density="compact"
        />
      ) : items.length === 0 && searching ? (
        <StatePanel
          kind="empty"
          icon="search"
          title="没有匹配的模型"
          description="换个名称或简介关键词再试。"
          testId="item-model-binding-search-empty"
          density="compact"
        />
      ) : items.length === 0 ? (
        <StatePanel
          kind="empty"
          icon="cube"
          title="没有可绑定的已发布模型"
          description="家庭模型发布后会出现在这里；也可以返回生成新模型。"
          density="compact"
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
                onClick={() => onBind(entry.id, digest, { name: entry.name, scope: entry.scope })}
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
    </Stack>
  );
}
