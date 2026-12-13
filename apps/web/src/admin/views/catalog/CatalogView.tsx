/**
 * 管理台「商品目录」视图：作用域页签 + 搜索/分类筛选 + 表格 + 详情 + 家庭商品编辑/停用
 * + 第三方缓存删除。
 *
 * 数据：`GET /catalog/products`（游标分页，服务端 scope/q 过滤）。
 * 写：`POST/PATCH/DELETE /catalog/family-products`（家庭商品；If-Match）；
 *     `DELETE /catalog/third-party-products/:id`（仅第三方缓存；If-Match 硬删除）。
 * 系统目录与第三方缓存只读：不渲染编辑/停用入口，第三方详情只提供「删除缓存条目」。
 */
import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { CatalogProduct } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { EmptyState, MetaRow } from "../../../components/Bits";
import { DataTable, type DataTableColumn } from "../../../components/desktop/DataTable";
import { FilterBar } from "../../../components/desktop/FilterBar";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { DesktopInspector, DesktopInspectorSection } from "../../../components/desktop/Inspector";
import { PageState } from "../../../app/states/PageState";
import { useOnlineStatus } from "../../../data/index";
import {
  useAdminStatus,
  useRegisterAdminCommands,
  useRegisterAdminRows,
  type AdminCommand,
  type AdminRowController,
} from "../../app/admin-runtime";
import { useAdminCatalogProductsQuery } from "../../../features/admin/queries";
import {
  useDeleteThirdPartyProductMutation,
  useDeprecateFamilyProductMutation,
} from "../../../features/catalog/mutations";
import { describeAdminError } from "../../../features/admin/model";
import { TableRowAction } from "../../../components/ui";
import { ProductDialog } from "./ProductDialog";
import {
  CATALOG_TABS,
  THIRD_PARTY_DELETE_CONFIRMATION,
  barcodeText,
  canDeleteThirdPartyProduct,
  catalogCategoryOptions,
  catalogCountLabel,
  catalogRowTestIdPrefix,
  catalogStatusText,
  catalogSuggestionText,
  catalogTabLabel,
  catalogTabTestId,
  describeThirdPartyDeleteFailure,
  filterCatalogRows,
  isCatalogEditable,
  parseCatalogViewState,
  specsSummary,
  writeCatalogViewState,
  type CatalogViewState,
} from "./catalog-view-model";
import "../../styles/views/catalog.css";
import styles from "../../../components/screens/AdminCatalog.module.css";

/** 商品状态 → 共享 badge 类。 */
function statusBadgeClass(status: CatalogProduct["status"]): string {
  if (status === "active") return "badge badge--green";
  if (status === "deprecated") return "badge badge--accent";
  return "badge";
}

/** 商品目录视图。 */
export default function CatalogView() {
  const [searchParams, setSearchParams] = useSearchParams();
  const state = parseCatalogViewState(searchParams);
  const online = useOnlineStatus();
  const query = useAdminCatalogProductsQuery({
    limit: 30,
    scope: state.tab,
    ...(state.q ? { q: state.q } : {}),
  });
  const deprecate = useDeprecateFamilyProductMutation();
  const removeThirdParty = useDeleteThirdPartyProductMutation();

  const [searchInput, setSearchInput] = useState(state.q);
  const [dialog, setDialog] = useState<{ product: CatalogProduct | null } | null>(null);
  const [deprecateTarget, setDeprecateTarget] = useState<CatalogProduct | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CatalogProduct | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "notice" | "error"; text: string } | null>(
    null,
  );

  const loaded = useMemo(
    () => query.data?.pages.flatMap((page) => page.items) ?? [],
    [query.data],
  );
  const rows = useMemo(
    () => filterCatalogRows(loaded, state.category),
    [loaded, state.category],
  );
  const categories = useMemo(() => catalogCategoryOptions(loaded), [loaded]);
  const selected = state.detailId
    ? (loaded.find((product) => product.id === state.detailId) ?? null)
    : null;
  const activeIndex = state.detailId
    ? rows.findIndex((product) => product.id === state.detailId)
    : -1;

  // URL 是视图状态唯一来源：函数式更新保证连续操作不会互相覆盖旧快照。
  const update = useCallback(
    (patch: Partial<CatalogViewState>) => {
      setSearchParams(
        (previous) =>
          writeCatalogViewState(previous, { ...parseCatalogViewState(previous), ...patch }),
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const openDetail = (product: CatalogProduct) => {
    setFeedback(null);
    update({ detailId: product.id });
  };

  const openDeprecate = (product: CatalogProduct) => {
    if (!online) {
      setFeedback({ tone: "error", text: "离线时只能查看，联网后才能停用商品。" });
      return;
    }
    setFeedback(null);
    setDeprecateTarget(product);
  };

  const confirmDeprecate = () => {
    if (!deprecateTarget) return;
    const name = deprecateTarget.name;
    setFeedback(null);
    deprecate.mutate(
      { productId: deprecateTarget.id, version: deprecateTarget.version },
      {
        onSuccess: () => {
          setDeprecateTarget(null);
          setFeedback({
            tone: "notice",
            text: `已停用家庭商品「${name}」：条目保留，但不再参与条码解析与建议来源。`,
          });
        },
        onError: (cause) => setFeedback({ tone: "error", text: describeAdminError(cause) }),
      },
    );
  };

  const openThirdPartyDelete = (product: CatalogProduct) => {
    if (!canDeleteThirdPartyProduct(product)) return;
    if (!online) {
      setFeedback({ tone: "error", text: "离线时只能查看，联网后才能删除缓存。" });
      return;
    }
    setFeedback(null);
    setDeleteTarget(product);
  };

  const confirmThirdPartyDelete = () => {
    if (!deleteTarget || !canDeleteThirdPartyProduct(deleteTarget) || removeThirdParty.isPending) {
      return;
    }
    const target = deleteTarget;
    removeThirdParty.mutate(
      { productId: target.id, version: target.version },
      {
        onSuccess: () => {
          setDeleteTarget(null);
          update({ detailId: null });
          setFeedback({
            tone: "notice",
            text: `已删除缓存「${target.name}」，下次查询会重新请求 ShowAPI；已创建物品与家庭商品不受影响。`,
          });
        },
        onError: (cause) => {
          const failure = describeThirdPartyDeleteFailure(cause);
          setDeleteTarget(null);
          if (failure.clearSelection) update({ detailId: null });
          if (failure.reload) void query.refetch();
          setFeedback({ tone: "error", text: failure.text });
        },
      },
    );
  };

  const commands = useMemo<AdminCommand[]>(() => {
    const list: AdminCommand[] = [
      {
        id: "create",
        label: "新建家庭商品",
        group: "操作",
        icon: "plus",
        disabled: !online || state.tab !== "family",
        run: () => setDialog({ product: null }),
      },
      {
        id: "refresh",
        label: "刷新商品目录",
        group: "操作",
        icon: "history",
        run: () => void query.refetch(),
      },
    ];
    if (selected) {
      if (isCatalogEditable(selected)) {
        list.push({
          id: "edit",
          label: `编辑商品「${selected.name}」`,
          group: "操作",
          icon: "pencil",
          keys: ["E"],
          disabled: !online,
          run: () => setDialog({ product: selected }),
        });
      } else if (canDeleteThirdPartyProduct(selected)) {
        list.push({
          id: "delete-cache",
          label: `删除缓存「${selected.name}」`,
          group: "操作",
          icon: "trash",
          disabled: !online,
          run: () => {
            setFeedback(null);
            setDeleteTarget(selected);
          },
        });
      }
      list.push({
        id: "escape",
        label: "关闭商品详情",
        group: "操作",
        icon: "close",
        run: () => update({ detailId: null }),
      });
    }
    return list;
  }, [online, state.tab, selected, query]);

  const controller = useMemo<AdminRowController>(
    () => ({
      rowCount: rows.length,
      activeIndex,
      selectedCount: 0,
      setActiveIndex: (index) => {
        const row = rows[index];
        if (row) openDetail(row);
      },
      toggleSelection: () => undefined,
      openActive: () => {
        const row = activeIndex >= 0 ? rows[activeIndex] : null;
        if (row) openDetail(row);
      },
      clearSelection: () => update({ detailId: null }),
    }),
    [rows, activeIndex],
  );

  useRegisterAdminRows(controller);
  useRegisterAdminCommands(commands);
  useAdminStatus({
    count: catalogCountLabel(rows.length, loaded.length, query.hasNextPage ?? false),
    loading: query.isFetching,
    sync: query.isFetching ? "syncing" : "synced",
  });

  const columns = useMemo<DataTableColumn<CatalogProduct>[]>(
    () => [
      {
        id: "name",
        header: "商品",
        minWidth: 220,
        render: (product) => (
          <span className="adm-cell adm-cell--name">
            <strong className="u-clamp-1" title={product.name}>{product.name}</strong>
            <span className="adm-cell__sub">
              {barcodeText(product)} · {product.tags.slice(0, 2).join(" / ") || "无标签"}
            </span>
          </span>
        ),
      },
      {
        id: "scope",
        header: "作用域",
        width: 108,
        render: (product) => catalogTabLabel(product.scope),
      },
      {
        id: "brand",
        header: "品牌 / 分类",
        minWidth: 150,
        render: (product) => (
          <span className="adm-cell">
            <span>{product.brand ?? "—"}</span>
            <span className="adm-cell__sub">{product.category ?? "未分类"}</span>
          </span>
        ),
      },
      {
        id: "specs",
        header: "规格",
        minWidth: 140,
        priority: "low",
        render: (product) => specsSummary(product),
      },
      {
        id: "suggestion",
        header: "建议",
        minWidth: 150,
        priority: "low",
        render: (product) => (
          <span className="adm-cell__sub">{catalogSuggestionText(product)}</span>
        ),
      },
      {
        id: "status",
        header: "状态",
        width: 100,
        render: (product) => (
          <span className={statusBadgeClass(product.status)}>{catalogStatusText(product)}</span>
        ),
      },
      {
        id: "actions",
        header: "操作",
        width: 168,
        pin: "right",
        render: (product) => {
          const editable = isCatalogEditable(product);
          return (
            <span className="adm-row-actions adm-row-actions--wrap">
              <TableRowAction
                onClick={() => openDetail(product)}
                testId={`admin-product-detail-${product.id}`}
              >
                详情
              </TableRowAction>
              {editable && (
                <>
                  <TableRowAction
                    disabled={!online}
                    onClick={() => setDialog({ product })}
                    testId={`admin-product-edit-${product.id}`}
                  >
                    编辑
                  </TableRowAction>
                  <TableRowAction
                    tone="danger"
                    disabled={!online}
                    onClick={() => openDeprecate(product)}
                    testId={`admin-product-deprecate-${product.id}`}
                  >
                    停用
                  </TableRowAction>
                </>
              )}
            </span>
          );
        },
      },
    ],
    [online],
  );

  const resetFilters = () => {
    setSearchInput("");
    update({ q: "", category: "", detailId: null });
  };

  return (
    <div className="adm-view cat-view" data-testid="admin-view-catalog" data-admin-view="catalog">
      <div className="adm-inline-controls adm-tabs cat-tabs" role="tablist" aria-label="商品目录作用域">
        {CATALOG_TABS.map((tab) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={state.tab === tab.value}
            className="chip cat-tabs__item"
            onClick={() => update({ tab: tab.value, category: "", detailId: null })}
            data-testid={catalogTabTestId(tab.value)}
          >
            {tab.label}
            {tab.value !== "family" && <span className={styles.tabsReadonly}>只读</span>}
          </button>
        ))}
      </div>

      <FilterBar
        testId="admin-filter-catalog"
        ariaLabel="商品目录筛选"
        search={{
          value: searchInput,
          onChange: setSearchInput,
          onSubmit: () => update({ q: searchInput.trim(), detailId: null }),
          placeholder: "按名称/条码关键词搜索（服务端）",
          label: "搜索商品",
        }}
        filters={[
          {
            id: "category",
            label: "分类",
            value: state.category,
            variant: "select",
            options: [{ value: "", label: "全部分类" }, ...categories],
            onChange: (category) => update({ category }),
            disabled: categories.length === 0,
            disabledReason: "已加载条目还没有分类信息；继续加载后可筛选",
          },
        ]}
        count={{
          total: loaded.length,
          loaded: rows.length,
          label: catalogCountLabel(rows.length, loaded.length, query.hasNextPage ?? false),
        }}
        onReset={resetFilters}
        resetDisabled={!state.q && !state.category}
        loading={query.isFetching}
        actions={
          <>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => void query.refetch()}
              data-testid="admin-catalog-refresh"
            >
              <Icon name="history" size={14} strokeWidth={2} />
              刷新
            </button>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={!online || state.tab !== "family"}
              title={state.tab !== "family" ? "只有家庭目录可以新建商品" : undefined}
              onClick={() => setDialog({ product: null })}
              data-testid="admin-product-create"
            >
              <Icon name="plus" size={14} strokeWidth={2.2} />
              新建家庭商品
            </button>
          </>
        }
      />

      {feedback && (
        <div
          className={`state-banner adm-feedback${feedback.tone === "error" ? " adm-feedback--error" : ""}`}
          role={feedback.tone === "error" ? "alert" : "status"}
          data-testid="admin-feedback"
          data-tone={feedback.tone}
        >
          <span className="adm-feedback__text">{feedback.text}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setFeedback(null)}>
            收起
          </button>
        </div>
      )}

      {query.isPending && loaded.length === 0 ? (
        <PageState state="loading" title="正在加载商品目录…" />
      ) : query.isError && loaded.length === 0 ? (
        <PageState
          state="error"
          error={query.error}
          title="商品目录加载失败"
          actionLabel="重试"
          onAction={() => void query.refetch()}
        />
      ) : loaded.length === 0 ? (
        <EmptyState
          icon="tag"
          title="没有匹配的商品"
          caption="系统目录由初始化数据维护；家庭商品可以在家庭目录页签新建。"
          action={
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => update({ tab: "family", q: "", category: "" })}
            >
              切到家庭目录
            </button>
          }
        />
      ) : (
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(product) => product.id}
          activeId={state.detailId}
          onRowClick={(product) => openDetail(product)}
          onRowOpen={(product) => openDetail(product)}
          ariaLabel="商品目录"
          rowLabel={(product) => `商品 ${product.name}`}
          rowTestIdPrefix={catalogRowTestIdPrefix(state.tab)}
          minWidth={1080}
          empty={
            <EmptyState
              icon="search"
              title="没有匹配的商品"
              caption="分类筛选只作用于已加载条目；清除筛选或加载更多后重试。"
              action={
                <button type="button" className="btn btn--ghost btn--sm" onClick={resetFilters}>
                  清除筛选
                </button>
              }
            />
          }
          footer={
            query.hasNextPage ? (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => void query.fetchNextPage()}
                disabled={query.isFetchingNextPage}
                data-testid="admin-catalog-load-more"
              >
                {query.isFetchingNextPage ? "正在加载…" : "加载更多商品"}
              </button>
            ) : (
              <span className="adm-table__footnote">
                系统目录与第三方目录只读；家庭商品可编辑建议信息，停用后不再参与条码解析。
              </span>
            )
          }
        />
      )}

      <DesktopInspector
        open={selected !== null}
        title={selected?.name ?? "商品详情"}
        subtitle={
          selected
            ? `${catalogTabLabel(selected.scope)} · ${catalogStatusText(selected)}`
            : undefined
        }
        meta={selected ? `v${selected.version}` : undefined}
        onClose={() => update({ detailId: null })}
        actions={
          selected ? (
            canDeleteThirdPartyProduct(selected) ? (
              <button
                type="button"
                className="btn btn--danger btn--sm"
                disabled={!online || removeThirdParty.isPending}
                onClick={() => openThirdPartyDelete(selected)}
                data-testid="admin-catalog-third-party-delete"
              >
                <Icon name="trash" size={14} strokeWidth={2} />
                删除缓存条目
              </button>
            ) : isCatalogEditable(selected) ? (
              <>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={!online}
                  onClick={() => openDeprecate(selected)}
                  data-testid="admin-inspector-action-deprecate"
                >
                  停用
                </button>
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => setDialog({ product: selected })}
                  data-testid="admin-inspector-action-edit"
                >
                  编辑
                </button>
              </>
            ) : (
              <span className={styles.inspectorReadonly}>
                该作用域只读，不提供编辑、停用或删除入口。
              </span>
            )
          ) : undefined
        }
      >
        {selected && (
          <>
            <DesktopInspectorSection id="summary" title="基本信息">
              <MetaRow label="作用域">{catalogTabLabel(selected.scope)}</MetaRow>
              <MetaRow label="品牌">{selected.brand ?? "—"}</MetaRow>
              <MetaRow label="厂家">{selected.manufacturer ?? "—"}</MetaRow>
              <MetaRow label="分类">{selected.category ?? "未分类"}</MetaRow>
              <MetaRow label="条码">{barcodeText(selected)}</MetaRow>
              <MetaRow label="颜色">{selected.color ?? "—"}</MetaRow>
              <MetaRow label="尺寸">
                {selected.sizeCm
                  ? `${selected.sizeCm[0]} × ${selected.sizeCm[1]} × ${selected.sizeCm[2]} cm`
                  : "—"}
              </MetaRow>
              {selected.description && (
                <MetaRow label="描述">{selected.description}</MetaRow>
              )}
            </DesktopInspectorSection>

            <DesktopInspectorSection id="specs" title="规格">
              {selected.specs.length === 0 ? (
                <p className={styles.inspectorHint}>没有规格。</p>
              ) : (
                selected.specs.map((spec) => (
                  <MetaRow key={`${spec.label}-${spec.value}`} label={spec.label}>
                    {spec.value}
                  </MetaRow>
                ))
              )}
            </DesktopInspectorSection>

            <DesktopInspectorSection id="packaging" title="包装">
              {selected.packaging ? (
                <>
                  <MetaRow label="最小单位">{selected.packaging.base}</MetaRow>
                  <MetaRow label="内包装">
                    {selected.packaging.inner}（{selected.packaging.perInner}/
                    {selected.packaging.base}）
                  </MetaRow>
                  <MetaRow label="外包装">
                    {selected.packaging.outer}（{selected.packaging.perOuter}/
                    {selected.packaging.inner}）
                  </MetaRow>
                  <MetaRow label="记账层">{selected.packaging.level}</MetaRow>
                </>
              ) : (
                <p className={styles.inspectorHint}>未配置包装换算。</p>
              )}
            </DesktopInspectorSection>

            <DesktopInspectorSection id="suggestion" title="建议值（仅提示）">
              <MetaRow label="建议库存">
                {selected.suggestedStock === null ? "—" : `${selected.suggestedStock} 件`}
              </MetaRow>
              <MetaRow label="建议位置">{selected.suggestedPlace ?? "—"}</MetaRow>
              <p className={styles.inspectorHint}>
                建议值不写入库存、不自动落位；合并/批量治理为 P1 边界。
              </p>
            </DesktopInspectorSection>
          </>
        )}
      </DesktopInspector>

      <ProductDialog
        open={dialog !== null}
        product={dialog?.product ?? null}
        onClose={() => setDialog(null)}
        onSaved={(message) => setFeedback({ tone: "notice", text: message })}
      />

      <DesktopDialog
        open={deprecateTarget !== null}
        size="sm"
        title={`停用商品「${deprecateTarget?.name ?? ""}」`}
        subtitle="停用是软停用：条目保留，但不再参与条码解析，也不再作为建议来源。"
        onClose={() => setDeprecateTarget(null)}
        testId="admin-dialog"
        footer={
          <>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setDeprecateTarget(null)}
              data-testid="admin-dialog-cancel"
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn--danger btn--sm"
              onClick={confirmDeprecate}
              disabled={deprecate.isPending || !online}
              data-testid="admin-dialog-submit"
            >
              {deprecate.isPending ? "正在停用…" : "确认停用"}
            </button>
          </>
        }
      >
        <p className={styles.note} data-testid="admin-product-deprecate-dialog">
          已创建物品不受影响；停用只影响后续条码解析与目录建议。合并/批量治理为 P1 边界，本页不提供。
        </p>
      </DesktopDialog>

      <DesktopDialog
        open={deleteTarget !== null}
        size="sm"
        title={`删除缓存条目「${deleteTarget?.name ?? ""}」`}
        subtitle="仅删除第三方缓存，不删除物品，也不改动家庭商品。"
        onClose={() => {
          if (!removeThirdParty.isPending) setDeleteTarget(null);
        }}
        testId="admin-catalog-third-party-dialog"
        footer={
          <>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setDeleteTarget(null)}
              disabled={removeThirdParty.isPending}
              data-testid="admin-dialog-cancel"
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn--danger btn--sm"
              onClick={confirmThirdPartyDelete}
              disabled={removeThirdParty.isPending || !online}
              data-testid="admin-catalog-third-party-confirm"
            >
              {removeThirdParty.isPending ? "正在删除…" : "确认删除缓存"}
            </button>
          </>
        }
      >
        <p className={styles.note} data-testid="admin-catalog-third-party-note">
          {THIRD_PARTY_DELETE_CONFIRMATION}
        </p>
      </DesktopDialog>
    </div>
  );
}
