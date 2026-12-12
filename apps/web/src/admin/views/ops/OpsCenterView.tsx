/**
 * 管理台「运维中心」值班台：一个结论（M0）、两块证据（M1 数据恢复 / M2 站点与发布）、
 * 一条主机状态带（M3）、运行时状态区（模型库 RuntimeProfile 与健康）、一条活动流（M4）、
 * 一个折叠的主机出口（M5）与数据脚注（M6）。
 *
 * 数据（唯一数据源，只读）：
 * - `GET /admin/ops/status`：30 秒轮询；各区块独立降级（null + 中文 warnings）；
 * - `POST /admin/ops/actions`：owner 白名单动作入队（同 action 排队 409）；
 * - `GET /admin/ops/actions/{requestId}`：3 秒轮询到终态，成功后刷新聚合状态。
 *
 * 交互边界：
 * - 升级部署、恢复、演练、回滚只给可复制命令与手册入口，不提供 Web 执行；
 * - 一键动作二次确认写清命令/影响/失败后果/审计；同一时间只允许一个动作；
 * - 未知/过期/缺失是一等状态：不把空/未知渲染成绿色或 0；
 * - 详情走右侧 Inspector + `?detail=<module>`（活动详情再带 `&id=<requestId>`）深链。
 *
 * 边界：不发起额外查询；不在本视图递归渲染标题/说明（壳层已渲染）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { AdminOpsAction, AdminOpsStatus } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { PageState } from "../../../app/states/PageState";
import { useCan } from "../../../app/providers/SessionProvider";
import { Button } from "../../../components/ui";
import { Banner } from "../../../components/layout";
import styles from "../../../components/screens/AdminOps.module.css";
import { isAppError, useOnlineStatus } from "../../../data";
import { formatDateTime } from "../../../features/admin/model";
import {
  isTerminalOpsAction,
  useAdminOpsActionQuery,
  useAdminOpsStatusQuery,
} from "../../../features/admin/queries";
import { useAdminOpsActionMutation } from "../../../features/admin/mutations";
import {
  adminToast,
  useAdminStatus,
  useRegisterAdminCommands,
  type AdminCommand,
} from "../../app/admin-runtime";
import { OpsActionDialog } from "./OpsActionDialog";
import { OpsActionFeedback } from "./OpsActionFeedback";
import { OpsActivityList } from "./OpsActivityList";
import { OpsCliReference } from "./OpsCliReference";
import { OpsQueuePanel } from "./OpsQueuePanel";
import { OpsDetailInspector } from "./OpsDetailInspector";
import { OpsDomainCard } from "./OpsDomainCard";
import { OpsHealthSummaryCard } from "./OpsHealthSummary";
import OpsRuntimePanel from "./OpsRuntimePanel";
import { OpsHostStrip } from "./OpsHostStrip";
import { copyOpsText } from "./ops-clipboard";
import {
  opsBackupCard,
  opsCertificateRefreshNote,
  opsHealthSummary,
  opsHostStrip,
  opsMaintenanceBanner,
  opsMissingText,
  opsPrimaryActionModel,
  opsSiteCard,
} from "./ops-center-model";
import {
  OPS_ACTION_ID_PARAM,
  OPS_ACTIVITY_ID_PARAM,
  OPS_COPY_SUCCESS,
  OPS_DETAIL_PARAM,
  OPS_DOCS_HREF,
  describeOpsActionError,
  describeOpsActionPollError,
  isOpsDetailKind,
  isOpsStatusEmpty,
  opsActionBanner,
  opsActivityRows,
  opsGcCandidates,
  opsRecentActionById,
  opsServerBusy,
  type OpsActionKind,
  type OpsDetailKind,
} from "./ops-model";
import {
  activityDetailFromAction,
  activityDetailFromRecent,
  opsActivityDetail,
  opsBackupDetail,
  opsDetailUnavailable,
  opsHealthDetail,
  opsHostDetail,
  opsSiteDetail,
  type OpsActivityDetailInput,
  type OpsDetailModel,
} from "./ops-detail-model";
import "../../styles/views/ops.css";
import "../../styles/views/ops-center.css";
import "../../styles/views/ops-detail.css";

/** 首屏加载骨架（固定高度，避免布局跳动）。 */
function OpsCenterSkeleton() {
  return (
    <div className="ocenter ocenter--loading" data-testid="admin-ops-center-loading" aria-busy="true">
      <span className="sr-only">正在读取运维状态…</span>
      <div className="card ocenter-skeleton__health">
        <div className="adm-skeleton adm-skeleton--row" />
      </div>
      <div className="ocenter-grid">
        <div className="card ocenter-skeleton__card">
          <div className="adm-skeleton adm-skeleton--row" />
        </div>
        <div className="card ocenter-skeleton__card">
          <div className="adm-skeleton adm-skeleton--row" />
        </div>
      </div>
      <div className="card ocenter-skeleton__strip">
        <div className="adm-skeleton adm-skeleton--row" />
      </div>
      <div className="card ocenter-skeleton__activity">
        <div className="adm-skeleton adm-skeleton--row" />
      </div>
    </div>
  );
}

/** 解析活动详情输入：优先当前轮询动作，其次最近活动记录。 */
function resolveActivityInput(
  data: AdminOpsStatus | undefined,
  currentAction: AdminOpsAction | null,
  requestId: string | null,
): OpsActivityDetailInput | null {
  if (!requestId) return null;
  if (currentAction && currentAction.requestId === requestId) {
    return activityDetailFromAction(currentAction);
  }
  const recent = opsRecentActionById(data?.actions ?? null, requestId);
  return recent ? activityDetailFromRecent(recent) : null;
}

/** 按详情面构建 Inspector 模型。 */
function buildDetailModel(
  data: AdminOpsStatus,
  kind: OpsDetailKind | null,
  activity: OpsActivityDetailInput | null,
): OpsDetailModel | null {
  if (!kind) return null;
  if (kind === "backup") return opsBackupDetail(data.backup);
  if (kind === "site") return opsSiteDetail(data.releases, data.certificate, data.system);
  if (kind === "host") return opsHostDetail(data.system, data.generatedAt);
  if (kind === "health") return opsHealthDetail(data);
  if (!activity) {
    return {
      kind: "activity",
      title: "操作详情",
      subtitle: null,
      sections: [],
      unavailable: opsDetailUnavailable("activity"),
      actions: [],
    };
  }
  return opsActivityDetail(activity);
}

/** 运维中心视图。 */
export default function OpsCenterView() {
  const status = useAdminOpsStatusQuery();
  const canOperate = useCan("owner");
  const online = useOnlineStatus();
  const mutation = useAdminOpsActionMutation();
  const [params, setParams] = useSearchParams();

  // 已提交操作的本地追踪：保留入队响应，轮询数据到达前也能展示 pending。
  const [tracked, setTracked] = useState<AdminOpsAction | null>(null);
  const [dialogAction, setDialogAction] = useState<OpsActionKind | null>(null);
  const [dialogReplayOf, setDialogReplayOf] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  // 终态操作在活动流高亮 2 秒（不自动滚动，避免把用户视线从结果条拽走）。
  const [highlightRequestId, setHighlightRequestId] = useState<string | null>(null);

  // 刷新/回跳恢复：URL 里的 action-id 参与轮询，避免结果条在刷新后丢失。
  const urlActionId = params.get(OPS_ACTION_ID_PARAM);
  const trackedRequestId = tracked?.requestId ?? urlActionId;
  const actionQuery = useAdminOpsActionQuery(trackedRequestId);
  const currentAction = actionQuery.data ?? tracked ?? null;
  const actionInProgress = currentAction !== null && !isTerminalOpsAction(currentAction);
  // 单动作约束以服务端队列为准：其他会话提交的动作同样禁用本页动作按钮。
  const serverBusy = status.data ? opsServerBusy(status.data.actions) : false;
  const actionBusy = mutation.isPending || actionInProgress || serverBusy;
  const pollError = actionQuery.isError ? describeOpsActionPollError(actionQuery.error) : null;

  const refresh = useCallback(() => void status.refetch(), [status.refetch]);
  const refreshedActionRef = useRef<string | null>(null);

  // 操作终态后刷新一次聚合状态（备份/校验/证书段与最近活动随之更新），并短暂高亮活动首行。
  useEffect(() => {
    if (!currentAction || !isTerminalOpsAction(currentAction)) return;
    if (refreshedActionRef.current === currentAction.requestId) return;
    refreshedActionRef.current = currentAction.requestId;
    setHighlightRequestId(currentAction.requestId);
    void refresh();
    const timer = window.setTimeout(() => setHighlightRequestId(null), 2_400);
    return () => window.clearTimeout(timer);
  }, [currentAction, refresh]);

  const rawDetail = params.get(OPS_DETAIL_PARAM);
  const detailKind: OpsDetailKind | null = isOpsDetailKind(rawDetail) ? rawDetail : null;
  const activityId = detailKind === "activity" ? params.get(OPS_ACTIVITY_ID_PARAM) : null;

  /** 写 URL：打开详情用 push，关闭详情用 replace，保证返回键行为可预期。 */
  const writeDetail = useCallback(
    (kind: OpsDetailKind | null, requestId: string | null = null, mode: "push" | "replace" = "push") => {
      const next = new URLSearchParams(params);
      if (kind) next.set(OPS_DETAIL_PARAM, kind);
      else next.delete(OPS_DETAIL_PARAM);
      if (kind === "activity" && requestId) next.set(OPS_ACTIVITY_ID_PARAM, requestId);
      else next.delete(OPS_ACTIVITY_ID_PARAM);
      setParams(next, { replace: mode === "replace" });
    },
    [params, setParams],
  );
  const openDetail = useCallback(
    (kind: OpsDetailKind, requestId: string | null = null) => writeDetail(kind, requestId, "push"),
    [writeDetail],
  );
  const closeDetail = useCallback(() => writeDetail(null, null, "replace"), [writeDetail]);

  const openAction = useCallback((action: OpsActionKind, replayOf: string | null = null) => {
    setDialogError(null);
    setDialogAction(action);
    setDialogReplayOf(replayOf);
  }, []);

  const openReplay = useCallback(
    (action: OpsActionKind, requestId: string) => openAction(action, requestId),
    [openAction],
  );

  const closeDialog = useCallback(() => {
    if (mutation.isPending) return;
    setDialogAction(null);
    setDialogReplayOf(null);
    setDialogError(null);
  }, [mutation.isPending]);

  const confirmAction = useCallback(() => {
    if (!dialogAction) return;
    setDialogError(null);
    mutation.mutate(
      {
        action: dialogAction,
        ...(dialogReplayOf === null ? {} : { replayOf: dialogReplayOf }),
      },
      {
        onSuccess: (action) => {
          setTracked(action);
          setDialogAction(null);
          setDialogReplayOf(null);
          // requestId 写入 URL：刷新回来仍能看到进行中/终态结果。
          const next = new URLSearchParams(params);
          next.set(OPS_ACTION_ID_PARAM, action.requestId);
          setParams(next, { replace: true });
        },
        onError: (error) => setDialogError(describeOpsActionError(error)),
      },
    );
  }, [dialogAction, dialogReplayOf, mutation, params, setParams]);

  const dismissAction = useCallback(() => {
    setTracked(null);
    const next = new URLSearchParams(params);
    next.delete(OPS_ACTION_ID_PARAM);
    setParams(next, { replace: true });
  }, [params, setParams]);

  const copyCommand = useCallback((command: string) => {
    void copyOpsText(command).then((ok) => {
      if (ok) adminToast.success(OPS_COPY_SUCCESS, "命令已复制，请到 .51 受控跳板终端执行。");
      else adminToast.error("复制失败", "请手动选中命令文本后复制。");
    });
  }, []);

  const data = status.data;
  const nowMs = Date.now();
  const empty = data ? isOpsStatusEmpty(data) : false;
  const summary = data ? opsHealthSummary(data, nowMs) : null;
  const backupCard = data ? opsBackupCard(data.backup, data.system, nowMs) : null;
  const siteCard = data ? opsSiteCard(data.releases, data.certificate, data.system, nowMs) : null;
  const hostStrip = data ? opsHostStrip(data.system, nowMs) : null;
  const activityRows = data ? opsActivityRows(data.actions, { nowMs }) : [];
  const missingText = data ? opsMissingText(data) : null;

  const activityInput = resolveActivityInput(data, currentAction, activityId);
  const detailModel = data ? buildDetailModel(data, detailKind, activityInput) : null;
  const detailRawMessage = activityInput?.message ?? null;

  // 全页唯一 primary：由「最高严重度 + 可行动」选择（证书临期 > 备份失败 > 校验失败 > 磁盘 > 常规备份）。
  const primary = data
    ? opsPrimaryActionModel(data, canOperate, nowMs)
    : { action: null, reason: null };
  const primaryAction: OpsActionKind | null = primary.action;
  const maintenanceBanner = data ? opsMaintenanceBanner(data) : null;
  const certRefreshNote = opsCertificateRefreshNote(
    currentAction?.action ?? null,
    currentAction?.status ?? null,
  );

  const gcCandidates = data
    ? opsGcCandidates(data.releases, nowMs)
    : [];
  const gcRetentionText = data?.releases
    ? `保留 ${String(data.releases.retention.releases)} 个版本 / ${String(data.releases.retention.days)} 天`
    : null;

  // 命令面板：只读动作 + 复制命令；不注册"执行动作"的快捷键（防误触）。
  const commands = useMemo<readonly AdminCommand[]>(() => {
    const list: AdminCommand[] = [
      {
        id: "refresh-ops-center",
        label: "刷新运维状态",
        group: "操作",
        icon: "history",
        keywords: "刷新 运维 备份 发布 证书 状态",
        run: refresh,
      },
    ];
    if (data && !empty) {
      list.push(
        {
          id: "ops-detail-backup",
          label: "打开数据恢复详情",
          group: "操作",
          icon: "history",
          keywords: "备份 校验 演练 恢复",
          run: () => openDetail("backup"),
        },
        {
          id: "ops-detail-site",
          label: "打开站点与发布详情",
          group: "操作",
          icon: "shield",
          keywords: "版本 部署 回滚 证书 发布",
          run: () => openDetail("site"),
        },
        {
          id: "ops-detail-host",
          label: "打开主机与计划详情",
          group: "操作",
          icon: "globe",
          keywords: "磁盘 定时器 快照 主机",
          run: () => openDetail("host"),
        },
        {
          id: "ops-detail-health",
          label: "查看关注项",
          group: "操作",
          icon: "bell",
          keywords: "告警 关注 主机提示",
          run: () => openDetail("health"),
        },
      );
    }
    // 命令面板只放最常用的两条诊断交接（完整分组在 M5 交接区）。
    list.push({
      id: "ops-copy-doctor",
      label: "复制宿主自检命令",
      group: "操作",
      icon: "lock",
      keywords: "复制命令 doctor 自检 主机 运维",
      run: () => copyCommand("ops --env production doctor --json"),
    });
    list.push({
      id: "ops-copy-status",
      label: "复制刷新状态命令",
      group: "操作",
      icon: "lock",
      keywords: "复制命令 status 状态 主机 运维",
      run: () => copyCommand("ops --env production status --json"),
    });
    if (detailKind) {
      list.push({
        id: "escape",
        label: "关闭详情",
        group: "当前对象",
        icon: "close",
        keywords: "关闭 详情 inspector",
        run: closeDetail,
      });
    }
    return list;
  }, [closeDetail, copyCommand, data, detailKind, empty, openDetail, refresh]);
  useRegisterAdminCommands(commands);

  // 状态栏只承载同步/加载信息；生成时间只在 M0 与页脚脚注出现，避免重复。
  useAdminStatus(
    useMemo(
      () => ({
        // 状态栏只放短计数，避免 1024 档回落到长视图说明造成底部状态栏文字重叠。
        count: status.data ? "运行结论与操作队列" : "运维值班台",
        loading: status.isFetching,
      }),
      [status.data, status.isFetching],
    ),
  );

  if (status.isPending) return <OpsCenterSkeleton />;

  if (status.isError) {
    const forbidden = isAppError(status.error) && status.error.status === 403;
    return (
      <div className="adm-view ocenter" data-testid="admin-view-ops-center" data-admin-view="ops-center">
        <div data-testid={forbidden ? "admin-ops-center-permission" : "admin-ops-center-error"}>
          <PageState
            state={forbidden ? "permission-denied" : "error"}
            error={status.error}
            requiredPermission={forbidden ? "admin" : undefined}
            title={forbidden ? "没有权限查看运维中心" : "运维状态加载失败"}
            description={
              forbidden ? "需要 owner 或 admin 角色才能查看运维中心状态。" : undefined
            }
            actionLabel="重试"
            onAction={refresh}
          />
        </div>
      </div>
    );
  }

  if (!data || !summary) return <OpsCenterSkeleton />;

  const feedback = currentAction ? opsActionBanner(currentAction) : null;

  return (
    <div className="adm-view ocenter" data-testid="admin-view-ops-center" data-admin-view="ops-center">
      <OpsHealthSummaryCard
        summary={summary}
        generatedAt={data.generatedAt}
        loading={status.isFetching}
        canOperate={canOperate}
        onRefresh={refresh}
        onOpenIssues={() => openDetail("health")}
      />

      {data ? (
        <OpsQueuePanel
          actions={data.actions}
          canOperate={canOperate}
          nowMs={nowMs}
          onOpenDetail={(requestId) => openDetail("activity", requestId)}
          onExplainCancelUnsupported={() =>
            adminToast.info(
              "取消排队动作需要宿主协议",
              "当前控制面只支持执行，不支持撤销已排队请求；请等待执行或超时过期，避免重复提交。",
            )
          }
        />
      ) : null}

      {maintenanceBanner ? (
        <Banner
          role="alert"
          icon="shield"
          title={maintenanceBanner.title}
          caption={maintenanceBanner.caption}
          testId="admin-ops-maintenance-banner"
        />
      ) : null}

      {certRefreshNote ? (
        <Banner
          role="status"
          icon="check"
          title="证书续期结果"
          caption={certRefreshNote}
          testId="admin-ops-cert-renew-note"
        />
      ) : null}

      {feedback ? (
        <OpsActionFeedback
          model={feedback}
          pollError={pollError}
          onDismiss={dismissAction}
          onRetry={() => void actionQuery.refetch()}
          {...(canOperate && feedback.replayable && currentAction
            ? { onReplay: () => openReplay(currentAction.action, currentAction.requestId) }
            : {})}
          {...(feedback.detailRequestId
            ? { onDetail: () => openDetail("activity", feedback.detailRequestId ?? null) }
            : {})}
        />
      ) : null}

      {empty ? (
        <>
          <section className="card ocenter-degraded" data-testid="admin-ops-center-empty">
            <h2 className="t-title-3">为什么看不到状态</h2>
            <p className="ocenter-degraded__text t-footnote t-secondary">
              主机状态文件缺失或不可读。服务端返回了可读空态与主机提示（列在结论条），本页不伪造
              备份/发布状态，也不把空数据当成健康。
            </p>
            <p className="ocenter-degraded__diagnostic t-caption t-tertiary">
              诊断：在主机执行 <code className={styles.mono}>ops --env production status --json</code> 检查状态生成与控制代理；
              确认状态刷新定时器、只读挂载与队列权限正常后刷新本页。
            </p>
            <div className="ocenter-degraded__actions">
              <Button variant="ghost" size="sm" icon="history" onClick={refresh} testId="admin-ops-center-empty-refresh">
                重新读取
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon="lock"
                onClick={() => copyCommand("ops --env production status --json")}
                testId="admin-ops-center-empty-copy-status"
              >
                复制诊断命令
              </Button>
            </div>
          </section>
          <OpsCliReference status={data} focusGroup={detailKind === "backup" ? "backup" : detailKind === "site" ? "release" : detailKind === "host" ? "diagnose" : null} />
          <footer className="ocenter-footer t-caption t-tertiary" data-testid="admin-ops-center-footnote">
            <span>
              暂无可用状态快照；服务端回退时间 {formatDateTime(data.generatedAt)}。
              每 30 秒刷新。
            </span>
            <a
              className="btn btn--link tap-target"
              data-tone="neutral"
              href={OPS_DOCS_HREF}
              target="_blank"
              rel="noreferrer"
              data-testid="admin-ops-center-docs"
            >
              运维手册
              <Icon name="external" size={14} strokeWidth={2} />
            </a>
          </footer>
        </>
      ) : (
        <>
          <div className="ocenter-grid">
            {backupCard ? (
              <OpsDomainCard
                model={backupCard}
                icon="history"
                canOperate={canOperate}
                busy={actionBusy}
                primaryAction={primaryAction}
                onAction={openAction}
                onOpenDetail={() => openDetail("backup")}
                testId="admin-ops-backup"
                detailTestId="admin-ops-detail-backup"
              />
            ) : null}
            {siteCard ? (
              <OpsDomainCard
                model={siteCard}
                icon="shield"
                canOperate={canOperate}
                busy={actionBusy}
                primaryAction={primaryAction}
                onAction={openAction}
                onOpenDetail={() => openDetail("site")}
                testId="admin-ops-releases"
                detailTestId="admin-ops-detail-site"
              />
            ) : null}
          </div>

          {hostStrip ? <OpsHostStrip model={hostStrip} onOpenDetail={() => openDetail("host")} /> : null}

          <OpsRuntimePanel />

          <OpsActivityList
            actions={data.actions}
            rows={activityRows}
            highlightRequestId={highlightRequestId}
            canOperate={canOperate}
            busy={actionBusy}
            onOpenDetail={(requestId) => openDetail("activity", requestId)}
            onReplay={openReplay}
          />

          <OpsCliReference status={data} focusGroup={detailKind === "backup" ? "backup" : detailKind === "site" ? "release" : detailKind === "host" ? "diagnose" : null} />

          <footer className="ocenter-footer t-caption t-tertiary" data-testid="admin-ops-center-footnote">
            <span>
              数据来自主机只读状态快照（ops status），生成于 {formatDateTime(data.generatedAt)}（
              {summary.freshness.label}）；每 30 秒刷新。
              {missingText ? ` ${missingText}。` : ""}
            </span>
            <a
              className="btn btn--link tap-target"
              data-tone="neutral"
              href={OPS_DOCS_HREF}
              target="_blank"
              rel="noreferrer"
              data-testid="admin-ops-center-docs"
            >
              运维手册
              <Icon name="external" size={14} strokeWidth={2} />
            </a>
          </footer>
        </>
      )}

      {dialogAction ? (
        <OpsActionDialog
          action={dialogAction}
          replayOf={dialogReplayOf}
          online={online}
          pending={mutation.isPending}
          errorText={dialogError}
          gcCandidates={gcCandidates}
          retentionText={gcRetentionText}
          certificate={data.certificate}
          onClose={closeDialog}
          onConfirm={confirmAction}
        />
      ) : null}

      <OpsDetailInspector
        kind={detailKind}
        model={detailModel}
        canOperate={canOperate}
        busy={actionBusy}
        rawMessage={detailRawMessage}
        {...(canOperate && detailKind === "activity" && activityInput && activityInput.status === "failed"
          ? { onReplay: () => openReplay(activityInput.action, activityInput.requestId) }
          : {})}
        onClose={closeDetail}
        onAction={openAction}
      />
    </div>
  );
}
