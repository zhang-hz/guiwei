/**
 * 管理台「审计」视图：只读查询、动作/操作者筛选与行详情。
 *
 * 数据：`useAdminAuditQuery`（服务端 `action`/`actionPrefix`/`actorId`/`entityType`/`entityId`/
 * `result`/`createdFrom` 筛选 + 游标）。
 * 边界：
 * - 审计只追加、不可编辑/删除/导出；详情只展示脱敏摘要、错误码与 requestId，不展示令牌/IP；
 * - 主文本不直出原始动作码/实体 uuid/错误码：列表给人话，原始值只在详情出现；
 * - 操作者筛选按 `actorId`（成员 userId）提交，选项来自家庭成员工名单，不手写名单；
 * - 成员详情深链（entityType + entityId）直接落到本页并展示“按实体筛选”的清除入口。
 */
import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { AdminAuditEntry } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { EmptyState, MetaRow } from "../../../components/Bits";
import { DataTable, Pager, type DataTableColumn } from "../../../components/desktop/DataTable";
import { FilterBar, type FilterBarFilter } from "../../../components/desktop/FilterBar";
import { Banner } from "../../../components/layout/Banner";
import { Button } from "../../../components/ui";
import styles from "../../../components/screens/AdminOps.module.css";
import {
  DesktopInspector,
  DesktopInspectorSection,
} from "../../../components/desktop/Inspector";
import { PageState } from "../../../app/states/PageState";
import {
  useAdminStatus,
  useRegisterAdminCommands,
  useRegisterAdminRows,
} from "../../app/admin-runtime";
import {
  auditActionLabel,
  auditEntityLabel,
  auditFailureLabel,
  auditResultLabel,
  formatDateTime,
} from "../../../features/admin/model";
import { useFamilyMembersQuery } from "../../../features/family/queries";
import { useAdminAuditQuery } from "../../../features/admin/queries";
import {
  AUDIT_ACTION_FILTER_OPTIONS,
  AUDIT_CLIENT_FILTER_BOUNDARY,
  AUDIT_ENTITY_FILTER_OPTIONS,
  AUDIT_RESULT_FILTER_OPTIONS,
  AUDIT_TIME_RANGE_OPTIONS,
  auditActionFilterValue,
  auditDetailLines,
  auditResultBadgeClass,
  auditSummaryLines,
  buildAuditQuery,
  isKnownAuditEntityType,
  parseAuditActionFilter,
  parseAuditTimeRange,
  type AuditFilterState,
} from "./model";
import "../../styles/views/ops.css";

/** URL 参数名。 */
const DETAIL_PARAM = "detail";

/** 从 URL 读取审计筛选状态；时间范围缺省回落到默认 30 天，其余非法值回落到不筛选。 */
function readAuditFilters(params: URLSearchParams): AuditFilterState {
  const result = params.get("result") ?? "";
  const actionFilter = parseAuditActionFilter(params.get("actionFilter") ?? params.get("action") ?? "");
  const knownResults = AUDIT_RESULT_FILTER_OPTIONS.map((option) => option.value as string);
  const entityType = params.get("entityType") ?? "";
  return {
    ...actionFilter,
    actorId: params.get("actorId") ?? "",
    entityType: isKnownAuditEntityType(entityType) ? entityType : "",
    entityId: params.get("entityId") ?? "",
    result: (knownResults.includes(result) ? result : "") as AuditFilterState["result"],
    range: parseAuditTimeRange(params.get("range")),
  };
}

/** 审计视图。 */
export default function AuditView() {
  const [params, setParams] = useSearchParams();
  const filters = readAuditFilters(params);
  const detailId = params.get(DETAIL_PARAM);
  const audit = useAdminAuditQuery(buildAuditQuery(filters));
  const members = useFamilyMembersQuery();
  // active 行由 J/K 本地移动；打开 Inspector 才写 URL（?detail=），避免浏览时污染历史。
  const [activeRowId, setActiveRowId] = useState<string | null>(null);

  const rawRows = useMemo(
    () => audit.data?.pages.flatMap((page) => page.items) ?? [],
    [audit.data],
  );
  const serverTotal = audit.data?.pages[0]?.total ?? rawRows.length;
  // 全部筛选在服务端执行（含结果/时间）；这里不再对已加载行做二次过滤，避免计数误导。
  const rows = rawRows;
  const detailRow = useMemo(
    () => rows.find((row) => row.id === detailId) ?? rawRows.find((row) => row.id === detailId),
    [rows, rawRows, detailId],
  );

  const writeParam = useCallback(
    (key: string, value: string, mode: "push" | "replace" = "replace") => {
      const next = new URLSearchParams(params);
      if (value) next.set(key, value);
      else next.delete(key);
      setParams(next, { replace: mode === "replace" });
    },
    [params, setParams],
  );

  const openDetail = useCallback(
    (id: string) => writeParam(DETAIL_PARAM, id, "push"),
    [writeParam],
  );
  const closeDetail = useCallback(() => writeParam(DETAIL_PARAM, "", "replace"), [writeParam]);

  const refresh = useCallback(() => {
    void audit.refetch();
  }, [audit]);

  const resetFilters = useCallback(() => {
    const next = new URLSearchParams(params);
    for (const key of [
      "action",
      "actionFilter",
      "actorId",
      "entityType",
      "entityId",
      "result",
      "range",
      DETAIL_PARAM,
    ]) {
      next.delete(key);
    }
    setParams(next, { replace: true });
    setActiveRowId(null);
  }, [params, setParams]);

  const hasFilters = Boolean(
    filters.action ||
      filters.actionPrefix ||
      filters.actorId ||
      filters.entityType ||
      filters.result ||
      filters.range,
  );

  const filterItems: FilterBarFilter[] = useMemo(() => {
    const memberOptions = [
      { value: "", label: "全部操作者" },
      ...(members.data?.items ?? []).map((member) => ({
        value: member.userId,
        label: `${member.displayName}${member.isSelf ? "（我）" : ""}`,
      })),
    ];
    return [
      {
        id: "action",
        label: "动作",
        value: auditActionFilterValue(filters),
        options: AUDIT_ACTION_FILTER_OPTIONS.map((option) => ({ ...option })),
        onChange: (value) => {
          const parsed = parseAuditActionFilter(value);
          const next = new URLSearchParams(params);
          next.delete("action");
          next.delete("actionFilter");
          if (parsed.action) next.set("action", parsed.action);
          else if (parsed.actionPrefix) next.set("actionFilter", `prefix:${parsed.actionPrefix}`);
          setParams(next, { replace: true });
        },
      },
      {
        id: "actor",
        label: "操作者",
        value: filters.actorId,
        options: memberOptions,
        onChange: (value) => writeParam("actorId", value),
      },
      {
        id: "entity",
        label: "实体类型",
        value: filters.entityType,
        options: AUDIT_ENTITY_FILTER_OPTIONS.map((option) => ({ ...option })),
        onChange: (value) => writeParam("entityType", value),
      },
      {
        id: "result",
        label: "结果",
        value: filters.result,
        options: AUDIT_RESULT_FILTER_OPTIONS.map((option) => ({ ...option })),
        onChange: (value) => writeParam("result", value),
      },
      {
        id: "range",
        label: "时间范围",
        value: filters.range,
        options: AUDIT_TIME_RANGE_OPTIONS.map((option) => ({ ...option })),
        onChange: (value) => writeParam("range", value),
      },
    ];
  }, [filters, members.data, writeParam, params, setParams]);

  const columns: readonly DataTableColumn<AdminAuditEntry>[] = useMemo(
    () => [
      {
        id: "time",
        header: "时间",
        width: 170,
        render: (row) => <span className={styles.mono}>{formatDateTime(row.createdAt)}</span>,
      },
      {
        id: "action",
        header: "动作",
        minWidth: 170,
        render: (row) => (
          <span className="adm-audit__action" title={row.action}>
            <span>{auditActionLabel(row.action)}</span>
          </span>
        ),
      },
      {
        id: "actor",
        header: "操作者",
        width: 130,
        render: (row) => row.actorName ?? "系统",
      },
      {
        id: "entity",
        header: "实体",
        minWidth: 130,
        render: (row) =>
          row.entityType ? (
            <span className="adm-audit__entity" title={row.entityId ?? undefined}>
              <span>{auditEntityLabel(row.entityType)}</span>
            </span>
          ) : (
            <span className={styles.mutedCell}>—</span>
          ),
      },
      {
        id: "result",
        header: "结果",
        width: 90,
        render: (row) => (
          <span
            className={auditResultBadgeClass(row.result)}
            data-testid={`admin-audit-result-${row.id}`}
          >
            {auditResultLabel(row.result)}
          </span>
        ),
      },
      {
        id: "failure",
        header: "失败原因",
        width: 140,
        priority: "low",
        render: (row) =>
          row.failureCode ? (
            <span className={styles.auditFailure} title={row.failureCode}>
              {auditFailureLabel(row.failureCode)}
            </span>
          ) : (
            <span className={styles.mutedCell}>—</span>
          ),
      },
    ],
    [],
  );

  const activeId = activeRowId ?? detailId;
  const activeIndex = activeId ? rows.findIndex((row) => row.id === activeId) : -1;
  const rowController = useMemo(
    () => ({
      rowCount: rows.length,
      activeIndex: activeIndex >= 0 ? activeIndex : -1,
      setActiveIndex: (index: number) => {
        setActiveRowId(rows[index]?.id ?? null);
      },
      toggleSelection: () => {
        // 审计只读，没有批量选择。
      },
      openActive: () => {
        const row = rows[activeIndex] ?? rows[0];
        if (row) openDetail(row.id);
      },
      clearSelection: () => {
        setActiveRowId(null);
        closeDetail();
      },
    }),
    [rows, activeIndex, openDetail, closeDetail, setActiveRowId],
  );
  useRegisterAdminRows(rows.length > 0 ? rowController : null);

  useRegisterAdminCommands(
    useMemo(
      () => [
        {
          id: "refresh",
          label: "刷新审计记录",
          group: "操作",
          icon: "history" as const,
          keywords: "刷新 审计",
          run: refresh,
        },
      ],
      [refresh],
    ),
  );

  useAdminStatus(
    useMemo(
      () => ({
        count: `已加载 ${rawRows.length} 条 · 当前显示 ${rows.length} 条`,
        loading: audit.isFetching,
        hint: hasFilters ? "已应用审计筛选" : undefined,
      }),
      [rawRows.length, rows.length, audit.isFetching, hasFilters],
    ),
  );

  if (audit.isPending) {
    return (
      <div className="adm-view adm-ops" data-testid="admin-view-audit" data-admin-view="audit">
        <PageState state="loading" title="正在加载审计记录" description="只读查询操作记录。" />
      </div>
    );
  }

  if (audit.isError) {
    return (
      <div className="adm-view adm-ops" data-testid="admin-view-audit" data-admin-view="audit">
        <PageState
          state="error"
          error={audit.error}
          title="审计记录加载失败"
          actionLabel="重试"
          onAction={refresh}
        />
      </div>
    );
  }

  return (
    <div className="adm-view adm-ops" data-testid="admin-view-audit" data-admin-view="audit">
      <section className="adm-audit" data-testid="admin-audit" aria-label="审计记录">
      <FilterBar
        filters={filterItems}
        count={{
          total: serverTotal,
          loaded: rows.length,
          label: `服务端共 ${serverTotal} 条 · 已加载 ${rawRows.length} 条 · 当前显示 ${rows.length} 条`,
        }}
        onReset={hasFilters ? resetFilters : undefined}
        resetDisabled={!hasFilters}
        loading={audit.isFetching && !audit.isPending}
        actions={
          <Button variant="ghost" size="sm" onClick={refresh} testId="admin-audit-refresh">
            <Icon name="history" size={14} strokeWidth={2} />
            刷新
          </Button>
        }
        testId="admin-filterbar"
        ariaLabel="审计筛选"
      />

      {filters.entityId ? (
        <Banner
          role="note"
          icon="users"
          title={`按实体筛选：${auditEntityLabel(filters.entityType)}`}
          caption={`只显示该对象的操作记录（成员详情/列表的“查看审计”入口）。`}
          testId="admin-audit-entity-filter"
        />
      ) : null}

      <Banner
        role="note"
        icon="lock"
        title="只读"
        caption={`${AUDIT_CLIENT_FILTER_BOUNDARY} 审计不可编辑、删除或导出。`}
        testId="admin-audit-boundary"
      />

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        activeId={activeId}
        onRowClick={(row) => {
          setActiveRowId(row.id);
          openDetail(row.id);
        }}
        onRowOpen={(row) => {
          setActiveRowId(row.id);
          openDetail(row.id);
        }}
        loading={audit.isFetching && rawRows.length === 0}
        testId="admin-table"
        ariaLabel="审计记录"
        rowTestIdPrefix="admin-audit-row"
        rowLabel={(row) => `${auditActionLabel(row.action)} ${row.id}`}
        empty={
          hasFilters ? (
            <EmptyState
              icon="search"
              title="没有匹配的审计记录"
              caption="换一个动作、操作者或时间范围，或者清除筛选后重试。"
              action={
                <Button variant="ghost" size="sm" onClick={resetFilters}>
                  清除筛选
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon="history"
              title="还没有审计记录"
              caption="创建、修改与批量等操作发生后会按追加方式记录在这里。"
            />
          )
        }
        footer={
          <Pager
            total={serverTotal}
            loaded={rawRows.length}
            hasMore={audit.hasNextPage}
            onNext={() => void audit.fetchNextPage()}
            nextLoading={audit.isFetchingNextPage}
            prevDisabled
          />
        }
      />

      <p className={`adm-ops__footnote ${styles.footnote}`}>
        游标分页：只向前加载新游标。动作/实体/结果/时间范围均为服务端筛选；列表给人话名称，
        原始动作码与实体 id 在详情中查看。
      </p>
      </section>

      <DesktopInspector
        open={Boolean(detailId)}
        title="审计详情"
        subtitle={detailRow ? auditActionLabel(detailRow.action) : "未找到记录"}
        meta={detailRow?.id}
        onClose={closeDetail}
      >
        {!detailRow ? (
          <PageState
            state="error"
            title="记录不存在或不在已加载范围"
            description="刷新列表后重试；审计记录不会被删除。"
            actionLabel="关闭详情"
            onAction={closeDetail}
          />
        ) : (
          <>
            <DesktopInspectorSection id="summary" title="基本信息">
              {auditDetailLines(detailRow).map((line) => (
                <MetaRow key={line.label} label={line.label}>
                  <span className={line.mono ? styles.mono : undefined}>{line.value}</span>
                </MetaRow>
              ))}
            </DesktopInspectorSection>

            <DesktopInspectorSection id="payload" title="变更摘要">
              {auditSummaryLines(detailRow.summary).length > 0 ? (
                <ul className={`adm-audit__summary ${styles.auditSummary}`}>
                  {auditSummaryLines(detailRow.summary).map((line) => (
                    <li key={line}>
                      <span className={styles.mono}>{line}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={`adm-ops__hint ${styles.hint}`}>服务端没有返回摘要字段。</p>
              )}
              <p className={`adm-ops__hint ${styles.hint}`}>
                摘要按服务端脱敏字段展示，不包含令牌、请求头或 IP。
              </p>
            </DesktopInspectorSection>

            <DesktopInspectorSection id="request" title="请求信息">
              <MetaRow label="请求 id">
                <span className={styles.mono}>{detailRow.requestId ?? "—"}</span>
              </MetaRow>
              <MetaRow label="结果">
                <span className={auditResultBadgeClass(detailRow.result)}>
                  {auditResultLabel(detailRow.result)}
                </span>
              </MetaRow>
              <MetaRow label="错误码">
                <span className={styles.mono}>{detailRow.failureCode ?? "—"}</span>
              </MetaRow>
            </DesktopInspectorSection>
          </>
        )}
      </DesktopInspector>
    </div>
  );
}
