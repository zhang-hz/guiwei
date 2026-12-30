/**
 * ScanCode：标签扫码取景 + 手输 + 结果（`/scan/code`，E1 唯一识别入口）。
 *
 * 流程：相机取景 → 本地预检（origin/路径/码串，0 请求）→ `POST /codes/resolve` → 同一结果页；
 * 手输与 `/s/:code` 登录回跳的 `?code=` 走同一预检与结果；失败六态都保留「输入标签码」出口。
 *
 * 边界：
 * - 不打开外链、不记录原文、不发无效请求（本地预检拒绝即止）；
 * - 扫码不写记录；打印/转移/停用等写入口在 LabelsSheet/TransferSheet；
 * - stored 物品的「加入待归位」是本页唯一写动作（显式 inbox 移动，成功后原地确认）；
 * - 离线保留已缓存 resolve 只读结果并给横幅；无缓存提示需要联网；
 * - `?code=` 直达时不再取景（不请求相机），返回走平台感知返回（`/find`）。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { CodeResolveResponse } from "@guiwei/shared";

import { ActionBar } from "../components/layout/ActionBar";
import { ScreenScaffold } from "../components/layout/ScreenScaffold";
import { Sheet } from "../components/layout/Sheet";
import { Icon } from "../lib/icons";
import { useOnlineStatus } from "../data/query/use-online-status";
import { useToast } from "../app/providers/ToastProvider";
import { useSession } from "../app/providers/SessionProvider";
import { usePlatformBack, usePlatformNavigate } from "../platform/usePlatformNavigate";
import { can } from "../features/session/model";
import { preflightManualCode, preflightScannedText, useQrScanner } from "../features/scanner";
import { useCodeResolveQuery } from "../features/codes/queries";
import { describeLabelError } from "../features/codes/model";
import {
  ScanResultView,
  type ScanInboxState,
  type ScanOutcome,
} from "../features/codes/components/ScanResultView";
import { useItemQuery } from "../features/item/queries";
import { useMoveItemByIdMutation } from "../features/item/mutations";
import { describePlacementError } from "../features/placement/model";
import { TransferSheet } from "../features/codes/components/TransferSheet";
import { RetireCodeDialog } from "../features/codes/components/RetireCodeDialog";
import { LabelsSheet } from "../features/labels/components/LabelsSheet";
import styles from "../features/labels/components/labels-scan.module.css";
import feedbackStyles from "../features/labels/components/labels-feedback.module.css";
import { Button, IconButton } from "../components/ui";

/** 扫码阶段：取景 / 解析中 / 结果。 */
type ScanStage = "scanning" | "resolving" | "result";

/** 解析目标：canonical 码串 + 扫码原文（手输无原文）。 */
interface ResolveTarget {
  code: string;
  raw: string | null;
}

/** 把 URL 里的 `?code=` 规范化成本地预检后的解析目标；非法返回 null。 */
function targetFromQuery(raw: string | null): ResolveTarget | null {
  if (!raw) return null;
  const result = preflightManualCode(raw);
  return result.kind === "label" ? { code: result.code, raw: null } : null;
}

/** 渲染扫码页。 */
export function ScanCodeScreen() {
  const navigate = usePlatformNavigate();
  const platformBack = usePlatformBack("/find");
  const online = useOnlineStatus();
  const toast = useToast();
  const { session } = useSession();
  const canWrite = can(session, "editor");
  const canRestore = can(session, "admin");
  const timeZone = session?.user?.timezone;
  const [params, setParams] = useSearchParams();
  const queryCode = params.get("code");

  const [stage, setStage] = useState<ScanStage>(() => (targetFromQuery(queryCode) ? "resolving" : "scanning"));
  const [target, setTarget] = useState<ResolveTarget | null>(() => targetFromQuery(queryCode));
  const [directEntry, setDirectEntry] = useState(Boolean(queryCode));
  const [manualOpen, setManualOpen] = useState(false);
  const [manualText, setManualText] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [retireOpen, setRetireOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  // stored 物品的「加入待归位」本地状态：成功后原地确认，失败行内说明，不重复写。
  const [inboxState, setInboxState] = useState<ScanInboxState>("idle");
  const [inboxError, setInboxError] = useState<string | null>(null);

  const handleRaw = useCallback((raw: string) => {
    const origin = typeof window === "undefined" ? "" : window.location.origin;
    const result = preflightScannedText(raw, origin);
    if (result.kind !== "label") {
      setLocalNotice(result.message);
      return;
    }
    setDirectEntry(false);
    setLocalNotice(null);
    setTarget({ code: result.code, raw });
    setStage("resolving");
  }, []);

  const scanner = useQrScanner(stage === "scanning", handleRaw);
  const resolveQuery = useCodeResolveQuery(target?.code ?? null, target?.raw ?? null);

  // `/s/:code` 登录回跳（或手改 `?code=`）：本地预检通过即直达解析，不经取景。
  useEffect(() => {
    if (!queryCode) return;
    const result = preflightManualCode(queryCode);
    if (result.kind !== "label") {
      setDirectEntry(false);
      setLocalNotice(result.message);
      setStage("scanning");
      setParams({}, { replace: true });
      return;
    }
    setDirectEntry(true);
    setTarget({ code: result.code, raw: null });
    setStage("resolving");
  }, [queryCode, setParams]);

  const outcome: ScanOutcome | null = useMemo(() => {
    if (stage !== "result" || !target) return null;
    if (resolveQuery.isError) return { kind: "error", error: describeLabelError(resolveQuery.error) };
    if (resolveQuery.data) return { kind: "resolved", resolve: resolveQuery.data };
    return null;
  }, [stage, target, resolveQuery.isError, resolveQuery.error, resolveQuery.data]);

  // 解析完成/失败后进入结果阶段；失败也允许原地重试。
  const resolvedData = resolveQuery.data;
  const resolvedError = resolveQuery.isError;
  useEffect(() => {
    if (stage === "resolving" && (resolvedData || resolvedError)) setStage("result");
  }, [stage, resolvedData, resolvedError]);

  // 结果到达时把焦点放到结果标题（读屏先读「找到了什么」，键盘用户不落在页面顶部）。
  useEffect(() => {
    if (stage !== "result") return;
    const title = document.querySelector<HTMLElement>('[data-testid="scan-result-title"]');
    title?.focus({ preventScroll: true });
  }, [stage, resolveQuery.data]);

  const resetToScan = () => {
    setMoreOpen(false);
    setTarget(null);
    setStage("scanning");
    setDirectEntry(false);
    setLocalNotice(null);
    setManualError(null);
    if (queryCode) setParams({}, { replace: true });
  };

  const submitManual = () => {
    const result = preflightManualCode(manualText);
    if (result.kind !== "label") {
      setManualError(result.message);
      return;
    }
    setManualError(null);
    setManualOpen(false);
    setLocalNotice(null);
    setDirectEntry(false);
    if (queryCode) setParams({}, { replace: true });
    setTarget({ code: result.code, raw: null });
    setStage("resolving");
  };

  const openManual = () => {
    setManualText("");
    setManualError(null);
    setManualOpen(true);
  };

  const onBack = () => {
    // `?code=` 直达（含系统相机登录回跳）：返回找物页；扫码进入结果：返回取景继续扫。
    if (directEntry) {
      platformBack();
      return;
    }
    if (stage !== "scanning") {
      resetToScan();
      return;
    }
    platformBack();
  };

  const resolved: CodeResolveResponse | null = outcome?.kind === "resolved" ? outcome.resolve : null;
  const entityId = resolved?.kind === "hit" ? resolved.item?.id ?? resolved.container?.id ?? "" : "";
  const codeId = resolved && "codeId" in resolved ? resolved.codeId : null;

  // stored（在库但无位置）物品：次操作「加入待归位」需要物品当前 version 才能安全写（If-Match）。
  // 只在命中且无柜体/格位时读取一次详情；已归位/容器命中不请求。
  const storedItemId =
    resolved?.kind === "hit" &&
    resolved.entityType === "item" &&
    !resolved.location.cabinetId &&
    !resolved.location.cellKey
      ? (resolved.item?.id ?? null)
      : null;
  const inboxItemQuery = useItemQuery(storedItemId ?? undefined);
  const moveToInbox = useMoveItemByIdMutation();

  // 换一次识别就重置行内反馈：上一条码的复制/加入待归位状态不能带到新结果。
  useEffect(() => {
    setCopyError(null);
    setInboxState("idle");
    setInboxError(null);
  }, [target?.code]);

  const retryResolve = () => {
    if (!target) return;
    setStage("resolving");
    void resolveQuery.refetch();
  };

  /**
   * 加入待归位：把无位置物品显式移入待归位（服务端 inbox 语义，幂等），成功后原地确认。
   * 禁用条件：非编辑角色/离线/物品版本未就绪/正在提交；失败保留结果卡并给行内原因。
   */
  const addToInbox = () => {
    if (storedItemId === null || !canWrite || !online || inboxState === "pending") return;
    const version = inboxItemQuery.data?.item.version;
    if (version === undefined) {
      setInboxError("正在读取物品信息，请稍后再试。");
      return;
    }
    setInboxState("pending");
    setInboxError(null);
    moveToInbox.mutate(
      { itemId: storedItemId, input: { to: { inbox: true } }, version },
      {
        onSuccess: () => {
          setInboxState("done");
          // 位置行与主操作按新事实刷新：仍无位置时数据一致，已归位则同步更新。
          void resolveQuery.refetch();
        },
        onError: (error) => {
          setInboxState("idle");
          setInboxError(describePlacementError(error));
        },
      },
    );
  };

  const primary = () => {
    if (!resolved) return;
    if (resolved.kind === "target_deleted") {
      navigate(resolved.entityType === "item" ? "/trash?tab=items" : "/trash?tab=containers");
      return;
    }
    if (resolved.kind !== "hit") return;
    if (resolved.entityType === "item") {
      const cabinetId = resolved.location.cabinetId;
      const cellKey = resolved.location.cellKey;
      navigate(
        cabinetId
          ? `/cabinets/${cabinetId}?focus=${encodeURIComponent(entityId)}${
              cellKey ? `&cell=${encodeURIComponent(cellKey)}` : ""
            }`
          : `/items/${entityId}`,
      );
      return;
    }
    const cabinetId = resolved.location.cabinetId;
    const containerId = resolved.container?.id ?? entityId;
    navigate(cabinetId ? `/cabinets/${cabinetId}?open=${encodeURIComponent(containerId)}` : "/spaces");
  };

  const viewDetail = () => {
    if (!resolved || resolved.kind !== "hit") return;
    if (resolved.entityType === "item") {
      navigate(`/items/${resolved.item?.id ?? entityId}`);
      return;
    }
    const cabinetId = resolved.location.cabinetId;
    if (cabinetId) navigate(`/cabinets/${cabinetId}?open=${encodeURIComponent(resolved.container?.id ?? "")}`);
  };

  /** 转移成功后：回到原实体详情生成新编码（成功页收尾动作）。 */
  const goSourceEntity = () => {
    setTransferOpen(false);
    if (!resolved || resolved.kind !== "hit") return;
    if (resolved.entityType === "item") {
      navigate(`/items/${resolved.item?.id ?? entityId}`);
      return;
    }
    const cabinetId = resolved.location.cabinetId;
    navigate(cabinetId ? `/cabinets/${cabinetId}?open=${encodeURIComponent(resolved.container?.id ?? "")}` : "/spaces");
  };

  const sheetContext =
    resolved?.kind === "hit" && entityId
      ? {
          entityType: resolved.entityType,
          entityId,
          entityName:
            resolved.entityType === "item"
              ? resolved.item?.name ?? "物品"
              : resolved.container?.name ?? "收纳盒",
          locationShort: resolved.location.path,
        }
      : null;

  // 命中实体是否真的已归位：无柜体/格位时服务端回填的「待归位」只是占位，不能当位置展示。
  const hitLocated =
    resolved?.kind === "hit" &&
    (resolved.entityType === "item"
      ? Boolean(resolved.location.cabinetId || resolved.location.cellKey)
      : Boolean(resolved.location.cabinetId));

  // 结果卡标题（用户文案）：结果态副标题只描述「在哪」，扫描态才讲怎么扫。
  const resultSubtitle = (() => {
    if (stage !== "result" || !resolved) return "扫物品或收纳盒上的二维码";
    if (resolved.kind === "hit") {
      if (hitLocated) return `在 ${resolved.location.path}`;
      // 无位置时服务端回填可读路径「待归位」；副标题沿用规格示例，位置行再解释加入待归位。
      return resolved.entityType === "item" ? "在 待归位" : "还没有位置";
    }
    if (resolved.kind === "target_deleted") return "对应内容在回收站";
    if (resolved.kind === "retired") return "标签已停用";
    if (resolved.kind === "unknown") return "未找到该标签";
    return "识别结果";
  })();

  /**
   * 结果态唯一主操作（§10.4 动作矩阵，固定在脚手架底栏）。
   *
   * 六态各自只给一个目的地：命中（带我去/查看物品/打开收纳盒/查看所在空间）、
   * 停用/未知/非标签（输入标签码）、回收站（去回收站恢复，无权限时手输）、
   * 网络失败（重试，离线时禁用并解释）。内容区不再渲染第二个 primary。
   */
  const resultPrimarySpec = ((current: ScanOutcome | null):
    | {
        label: string;
        onClick: () => void;
        disabled?: boolean;
      }
    | null => {
    if (stage !== "result" || current === null) return null;
    if (current.kind === "not_label") {
      return { label: "输入标签码", onClick: openManual };
    }
    if (current.kind === "error") {
      if (!current.error.retryable) return { label: "输入标签码", onClick: openManual };
      return { label: "重试", onClick: retryResolve, disabled: !online };
    }
    const targetResolve = current.resolve;
    if (targetResolve.kind === "target_deleted") {
      return canRestore
        ? { label: "去回收站恢复", onClick: primary }
        : { label: "输入标签码", onClick: openManual };
    }
    if (targetResolve.kind === "retired" || targetResolve.kind === "unknown") {
      return { label: "输入标签码", onClick: openManual };
    }
    if (targetResolve.entityType === "container") {
      return {
        label: targetResolve.location.cabinetId ? "打开收纳盒" : "查看所在空间",
        onClick: primary,
      };
    }
    return { label: hitLocated ? "带我去" : "查看物品", onClick: primary };
  })(outcome);

  const resultPrimary = resultPrimarySpec;
  const resultNotice =
    outcome?.kind === "error" && resultPrimarySpec?.disabled === true
      ? "离线时不能重试；联网后可再次查询这个标签。"
      : outcome?.kind === "resolved" &&
          outcome.resolve.kind === "target_deleted" &&
          !canRestore
        ? "恢复需要管理员权限，可以请管理员操作。"
        : undefined;

  return (
    <ScreenScaffold
      kind="pushed"
      title="扫标签"
      subtitle={resultSubtitle}
      onBack={onBack}
      navRight={
        stage === "result" ? (
          <IconButton
            label="再扫一个"
            icon="scan"
            onClick={resetToScan}
            testId="scan-code-again"
          />
        ) : undefined
      }
      actionBar={
        resultPrimary !== null ? (
          <ActionBar
            variant="pinned"
            primary={{
              label: resultPrimary.label,
              onClick: resultPrimary.onClick,
              disabled: resultPrimary.disabled ?? false,
              testId: "scan-result-primary",
            }}
            notice={resultNotice}
          />
        ) : undefined
      }
      testId="scan-code-screen"
    >
      <div className={styles.resultPage}>
        {!online && (
          <p className={styles.scanNotice} role="status" data-testid="scan-code-offline">
            离线 · 只能查看已同步的标签结果。请联网后再打印或补打。
          </p>
        )}

        {stage !== "result" && (
          <div className={styles.scanStage}>
            <div className={styles.scanVideoWrap} data-testid="scan-code-viewfinder">
              <video
                ref={scanner.videoRef}
                className={styles.scanVideo}
                muted
                playsInline
                aria-label="相机取景"
                data-testid="scan-code-video"
              />
              <span className={styles.scanViewfinder} aria-hidden="true" />
              <p className={styles.scanStatus} role="status">
                {stage === "resolving"
                  ? "正在识别这个标签…"
                  : localNotice ?? scanner.camera.message}
              </p>
            </div>
            {localNotice && (
              <p className={styles.scanNotice} role="status">
                {localNotice}
              </p>
            )}
            {scanner.notice && <p className={styles.scanNotice}>{scanner.notice}</p>}
            {scanner.camera.status === "denied" || scanner.camera.status === "error" ? (
              <Button variant="ghost" block onClick={() => void scanner.retry()}>
                重试相机
              </Button>
            ) : null}
            <div className={styles.scanActions}>
              <Button variant="primary" block testId="scan-code-manual" onClick={openManual}>
                <Icon name="pencil" size={17} strokeWidth={2} />
                输入标签码
              </Button>
            </div>
            <p className={styles.scanAllowance}>
              标签是归位自己生成的二维码；其他二维码不会被识别，也不会打开外链。
            </p>
          </div>
        )}

        {stage === "result" && outcome && (
          <ScanResultView
            outcome={outcome}
            canWrite={canWrite}
            canRestore={canRestore}
            timeZone={timeZone}
            onViewDetail={resolved?.kind === "hit" ? viewDetail : undefined}
            onAddToInbox={storedItemId !== null && canWrite && online ? addToInbox : undefined}
            inboxState={inboxState}
            inboxError={inboxError}
            onMore={canWrite && resolved?.kind === "hit" ? () => setMoreOpen(true) : undefined}
            onManualInput={openManual}
            onRetryQuery={retryResolve}
            onBackToFind={() => platformBack()}
            onCodeCopied={() => {
              setCopyError(null);
              toast.show("标签码已复制", { tone: "success" });
            }}
            onCodeCopyError={() => {
              // 复制失败用行内说明（可手动选中码串），不再用全局 Toast。
              setCopyError("复制失败，请手动选中标签码复制。");
            }}
            copyError={copyError}
          />
        )}
      </div>

      <Sheet
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        title="输入标签码"
        subtitle="标签底部有一行 17 位编码"
        testId="scan-manual-sheet"
        initialFocus='[data-testid="scan-manual-input"]'
      >
        <div className={styles.manualForm}>
          <label className="form-row">
            <span className="form-label">标签码</span>
            <input
              className={styles.manualInput}
              value={manualText}
              inputMode="text"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              placeholder="GW-0123-1000123-0"
              onChange={(event) => setManualText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") submitManual();
              }}
              data-testid="scan-manual-input"
            />
          </label>
          {manualError && (
            <p className={feedbackStyles.inlineNoteError} role="alert" data-testid="scan-manual-error">
              {manualError}
            </p>
          )}
          <Button variant="primary" block testId="scan-manual-submit" onClick={submitManual}>
            查看这个标签
          </Button>
          <p className={styles.scanAllowance}>只读查询，不会修改任何东西。</p>
        </div>
      </Sheet>

      {/*
        标签维护动作收进「更多」：结果首屏只保留 1 个主操作 + 1 行次操作，
        破坏性动作（停用并换新码）单独成行并用 danger 语义，二次确认由 RetireCodeDialog 承担。
      */}
      <Sheet
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        title="标签管理"
        subtitle="打印、转移或换新码"
        testId="scan-more-sheet"
      >
        <div>
          <Button
            variant="secondary"
            block
            icon="printer"
            testId="scan-more-print"
            onClick={() => {
              setMoreOpen(false);
              setSheetOpen(true);
            }}
          >
            打印标签
          </Button>
          {codeId ? (
            <Button
              variant="secondary"
              block
              icon="move"
              testId="scan-more-transfer"
              onClick={() => {
                setMoreOpen(false);
                setTransferOpen(true);
              }}
            >
              转移标签
            </Button>
          ) : null}
          {codeId ? (
            <Button
              variant="danger"
              block
              icon="tag"
              testId="scan-more-retire"
              onClick={() => {
                setMoreOpen(false);
                setRetireOpen(true);
              }}
            >
              停用并换新码
            </Button>
          ) : null}
          <p className={styles.scanAllowance}>停用后旧标签会失效，需要打印一张新标签。</p>
        </div>
      </Sheet>

      {sheetContext && (
        <LabelsSheet
          open={sheetOpen}
          context={sheetContext}
          canWrite={canWrite}
          onClose={() => setSheetOpen(false)}
        />
      )}
      {resolved?.kind === "hit" && codeId && (
        <TransferSheet
          open={transferOpen}
          onClose={() => {
            setTransferOpen(false);
            // 成功页点「完成」：同一张标签现在指向目标实体，重新解析刷新结果页。
            void resolveQuery.refetch();
          }}
          codeId={codeId}
          code={resolved.code}
          entityType={resolved.entityType}
          fromEntityId={entityId}
          fromName={
            resolved.entityType === "item" ? resolved.item?.name ?? "物品" : resolved.container?.name ?? "收纳盒"
          }
          onTransferred={() => {
            // 成功页保持可见（不自动关闭）；由「完成」收尾。
            toast.show("标签已转移", { tone: "success" });
          }}
          onIssueSource={goSourceEntity}
        />
      )}
      {resolved?.kind === "hit" && codeId && (
        <RetireCodeDialog
          open={retireOpen}
          onClose={() => setRetireOpen(false)}
          codeId={codeId}
          entityType={resolved.entityType}
          entityId={entityId}
          entityName={
            resolved.entityType === "item" ? resolved.item?.name ?? "物品" : resolved.container?.name ?? "收纳盒"
          }
          onDone={() => {
            setRetireOpen(false);
            toast.show("已换新码", { tone: "success" });
            void resolveQuery.refetch();
          }}
        />
      )}
    </ScreenScaffold>
  );
}
