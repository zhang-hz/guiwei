/**
 * 管理台模型工作台表格列定义。
 *
 * 职责：把工作台行渲染（模型名/作用域、状态、当前版本、生成目标、更新时间、唯一主操作）从视图
 * 组件中抽离为可复用列定义；行点击与主操作由视图注入。列宽策略与行标题 tone 走共享
 * `DataTable` 的 `sizing`/`titleTone`（T65 契约），视图不再私算列宽或复制按钮样式。
 *
 * 边界：不发起查询、不做权限判定；列只展示服务端 DTO 与派生徽标；模型列只表达作用域 + 名称，
 * 分类是独立「分类」列的只读 Tag（与名称副行分开，避免误读）；不展示内部 digest、运行时配置等
 * 工程字段（技术详情在详情 Dialog 内）。
 *
 * 依赖方向：`components/desktop/DataTable` 类型、`features/model-library` 徽标/视图模型、
 * `components/ui` 行内动作；禁止依赖其他视图。
 */
import { useMemo } from "react";
import type { WorkbenchModelView } from "@guiwei/shared";

import type { DataTableColumn } from "../../../components/desktop/DataTable";
import type { AdminCommand } from "../../app/admin-runtime";
import { TableRowAction } from "../../../components/ui";
import { Badge, Chip } from "../../../components/layout";
import {
  MODEL_STATE_LABELS,
  SCOPE_LABELS,
  TARGET_STATUS_LABELS,
  formatModelTime,
  modelStateTone,
  runStageLabel,
  scopeTone,
  targetStatusTone,
  workbenchPrimaryAction,
  type WorkbenchPrimaryAction,
} from "../../../features/model-library/view-model";

/** 列定义依赖的行动作。 */
export interface WorkbenchColumnsOptions {
  readonly onRowAction: (row: WorkbenchModelView, action: WorkbenchPrimaryAction) => void;
  /** 活跃生成的阶段（页面查询后以 map 传入；列定义不发起查询）。 */
  readonly runStages?: ReadonlyMap<string, string> | undefined;
}

/**
 * 构造工作台表格列。
 *
 * 列策略：模型名 `fill` + 行标题 tone，状态 `content` 收口 120（短字段），当前版本 `fill`，
 * 更新时间固定 120 右对齐，操作列 `content` 并固定到右侧；整行点击即打开详情，行内只保留
 * 唯一主操作，不再重复「详情」。
 *
 * @param options 行主操作回调。
 * @returns 表格列定义（含固定右侧操作列）。
 */
export function useWorkbenchColumns({
  onRowAction,
  runStages,
}: WorkbenchColumnsOptions): DataTableColumn<WorkbenchModelView>[] {
  return useMemo(
    () => [
      {
        id: "name",
        header: "模型",
        sizing: "fill",
        minWidth: 220,
        titleTone: "default",
        render: (row) => (
          <>
            <Badge tone={scopeTone(row.scope)}>{SCOPE_LABELS[row.scope]}</Badge>
            <span>{row.name}</span>
          </>
        ),
      },
      {
        id: "category",
        header: "分类",
        sizing: "content",
        maxWidth: 140,
        priority: "low",
        render: (row) =>
          row.category === null ? (
            <span className="adm-muted">未分类</span>
          ) : (
            <Chip readOnly title={row.category} testId={`workbench-category-${row.id}`}>
              {row.category}
            </Chip>
          ),
      },
      {
        id: "status",
        header: "状态",
        sizing: "content",
        maxWidth: 120,
        render: (row) => (
          <span className="adm-chips">
            <Badge tone={modelStateTone(row.status)}>{MODEL_STATE_LABELS[row.status]}</Badge>
            {row.pendingReviewCount > 0 && (
              <Badge tone="warning">{row.pendingReviewCount} 待审核</Badge>
            )}
          </span>
        ),
      },
      {
        id: "current",
        header: "当前版本",
        sizing: "fill",
        minWidth: 200,
        priority: "low",
        render: (row) =>
          row.currentRevision ? (
            <span className="adm-cell__sub">
              发布 {formatModelTime(row.currentRevision.publishedAt)}
            </span>
          ) : (
            <span className="adm-cell__sub">尚未发布</span>
          ),
      },
      {
        id: "production",
        header: "生成目标",
        sizing: "content",
        maxWidth: 140,
        priority: "low",
        render: (row) => {
          const stageLabel = row.activeRun ? runStageLabel(runStages?.get(row.activeRun.id)) : null;
          return (
            <span className="adm-cell__sub">
              {row.latestTarget ? (
                <Badge tone={targetStatusTone(row.latestTarget.status)}>
                  {TARGET_STATUS_LABELS[row.latestTarget.status]}
                </Badge>
              ) : (
                "无生成目标"
              )}
              {row.activeRun
                ? ` · ${row.activeRun.cancelRequested ? "取消中" : stageLabel ?? "生成中"}`
                : ""}
            </span>
          );
        },
      },
      {
        id: "updated",
        header: "更新时间",
        sizing: "fixed",
        width: 120,
        align: "right",
        priority: "low",
        render: (row) => <span className="adm-cell__sub">{formatModelTime(row.updatedAt)}</span>,
      },
      {
        id: "actions",
        header: "操作",
        sizing: "content",
        maxWidth: 180,
        pin: "right",
        render: (row) => {
          const action = workbenchPrimaryAction(row, null, null, row.scope);
          return (
            <TableRowAction tone="primary" onClick={() => onRowAction(row, action)}>
              {action.label}
            </TableRowAction>
          );
        },
      },
    ],
    [onRowAction, runStages],
  );
}

/** 工作台命令依赖。 */
export interface WorkbenchCommandOptions {
  readonly onCreate: () => void;
  readonly onRefresh: () => void;
}

/**
 * 模型工作台的管理台命令（命令面板/快捷键）。
 *
 * @param options 新建与刷新回调。
 * @returns 命令清单。
 */
export function useWorkbenchAdminCommands({
  onCreate,
  onRefresh,
}: WorkbenchCommandOptions): AdminCommand[] {
  return useMemo(
    () => [
      {
        id: "models-create",
        label: "生成系统模型",
        group: "操作",
        hint: "系统作用域；提交后进入运行面板",
        run: onCreate,
      },
      {
        id: "models-refresh",
        label: "刷新模型目录与工作台",
        group: "操作",
        run: onRefresh,
      },
    ],
    [onCreate, onRefresh],
  );
}
