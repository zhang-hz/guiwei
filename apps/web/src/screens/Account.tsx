/**
 * 账号页 `/account`：账号与安全控制台（推入页）。
 *
 * 信息架构（自上而下，按用户任务排序）：
 * 1. 身份摘要（只读：显示名/家庭/用户名/创建时间/上次登录/家庭时区）；
 * 2. 就绪风险（仅真实风险，全页最多一条、一个可执行动作）；
 * 3. 登录方式（密码 + Passkey 凭据，唯一「添加 Passkey」入口）；
 * 4. 登录设备（当前设备置顶、按设备分组、可辨识后可确认登出）；
 * 5. 恢复码（可用/格式/到期唯一事实句 + 唯一主行动）；
 * 6. 危险区（退出登录，二次确认、离线禁用）。
 *
 * 职责：页面编排、状态与确认层；纯展示映射在 `features/account/model`，
 * 设备区块在 `features/account/components/AccountDeviceSection`，安全 Sheet 在同域 components。
 *
 * 边界：不写家庭设置/成员管理；不直接拼按钮视觉类；不发起未封装的写请求。
 *
 * 依赖方向：screens → features/account + features/auth + features/family（复用共享表单）；
 * 不反向依赖路由装配。数据源唯一：`GET /auth/account`（含会话），不再另起会话请求。
 *
 * 关键不变量：
 * - 页头（导航行 + 返回）在加载/错误态同样存在；
 * - 风险文案与同屏事实一致；「添加 Passkey」全页只出现一次；
 * - 所有破坏性动作走 ConfirmFlow；离线时写操作禁用并解释。
 */
import { useEffect, useMemo, useState } from "react";

import type { PasskeySummary } from "@guiwei/shared";

import { PageState } from "../app/states/PageState";
import { CardSection, ListRow, ScreenScaffold } from "../components/layout";
import { ConfirmFlow } from "../components/patterns";
import { Button, LinkButton } from "../components/ui";
import panelStyles from "../components/screens/AccountPanels.module.css";
import { Icon } from "../lib/icons";
import { formatDateTime } from "../lib/datetime";
import { useNow } from "../lib/use-now";
import { useOnlineStatus } from "../lib/use-online-status";
import { usePlatformBack, usePlatformNavigate } from "../platform/usePlatformNavigate";
import { routeFallbackPath } from "../app/router/route-table";
import {
  useAccountQuery,
  useRevokeAllSessionsMutation,
} from "../features/auth/security-mutations";
import { useLogoutMutation, useRevokeSessionMutation } from "../features/session/queries";
import { RecoveryCodesSheet } from "../features/family/components/AccountSecurityForms";
import { describeAuthError } from "../features/auth/model";
import { timezoneDisplayLabel } from "../features/family/timezones";
import {
  accountRisk,
  accountStatusNotice,
  groupSessions,
  otherSessionCount,
  passkeyView,
  recoveryView,
  type AccountFeedback,
} from "../features/account/model";
import { AccountDeviceSection } from "../features/account/components/AccountDeviceSection";
import {
  AddPasskeySheet,
  ChangePasswordSheet,
  RemovePasskeySheet,
  RenamePasskeySheet,
  SetPasswordSheet,
} from "../features/account/components/AccountSecuritySheets";
import "../features/account/account.css";

/** 反馈归属区块；长页操作后反馈就地展示，不飘到页面顶部。 */
type FeedbackSection = "page" | "password" | "passkeys" | "sessions" | "recovery";

/** 页内反馈（成功自动消失，失败常驻到下一次操作）。 */
interface PageFeedback extends AccountFeedback {
  section: FeedbackSection;
}

/** 待确认的破坏性动作。 */
type PendingConfirm =
  | { kind: "session"; sessionId: string; deviceName: string }
  | { kind: "others"; count: number }
  | { kind: "logout" };

/** 区块内联反馈条。 */
function InlineFeedback({ feedback }: { feedback: PageFeedback | null }) {
  if (!feedback) return null;
  return (
    <div
      className={`inline-feedback inline-feedback--${feedback.tone}`}
      role={feedback.tone === "error" ? "alert" : "status"}
      data-testid="account-feedback"
      data-tone={feedback.tone}
    >
      <Icon name={feedback.tone === "error" ? "shield" : "check"} size={14} strokeWidth={2} />
      <span>{feedback.text}</span>
    </div>
  );
}

/**
 * 账号页根组件。
 *
 * @returns 推入页骨架（导航 + 滚动内容 + Sheet/确认层）。
 */
export function AccountScreen() {
  // 深链/冷启动没有历史栈时回到「家庭设置」（账号页的逻辑父级），而不是退出应用。
  const back = usePlatformBack(routeFallbackPath("/account"));
  const navigate = usePlatformNavigate();
  const account = useAccountQuery();
  const logout = useLogoutMutation();
  const revokeSession = useRevokeSessionMutation();
  const revokeAll = useRevokeAllSessionsMutation();
  const online = useOnlineStatus();
  const now = useNow();

  const [feedback, setFeedback] = useState<PageFeedback | null>(null);
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [addPasskeyOpen, setAddPasskeyOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<PasskeySummary | null>(null);
  const [removeTarget, setRemoveTarget] = useState<PasskeySummary | null>(null);
  const [copied, setCopied] = useState(false);

  /** 成功反馈 4s 后自动消失；错误常驻到下一次操作。 */
  useEffect(() => {
    if (feedback?.tone !== "notice") return;
    const timer = window.setTimeout(() => setFeedback(null), 4_000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  /** 复制用户名：成功/失败都在身份卡内就地反馈。 */
  const copyLoginId = (loginId: string) => {
    navigator.clipboard
      ?.writeText(loginId)
      .then(() => {
        setCopied(true);
        setFeedback({ section: "page", tone: "notice", text: "用户名已复制" });
      })
      .catch(() => {
        setFeedback({ section: "page", tone: "error", text: "复制失败，请长按用户名选择复制" });
      });
  };

  const data = account.data;
  const timeZone = data?.timezone;
  const timeOptions = useMemo(() => ({ now, timeZone }), [now, timeZone]);
  const groups = useMemo(
    () => groupSessions(data?.sessions ?? [], timeOptions),
    [data?.sessions, timeOptions],
  );
  const passkeys = data?.passkeys ?? [];
  const recovery = useMemo(
    () => (data ? recoveryView(data.recovery, timeOptions) : null),
    [data, timeOptions],
  );
  const risk = useMemo(
    () =>
      data
        ? accountRisk(
            { passwordSet: data.passwordSet, passkeys: data.passkeys, recovery: data.recovery },
            timeOptions,
          )
        : null,
    [data, timeOptions],
  );
  const statusNotice = data ? accountStatusNotice(data.user.status) : null;
  const otherCount = otherSessionCount(data?.sessions ?? []);
  const canRotate = Boolean(data && (data.passwordSet || (recovery?.available ?? 0) > 0));
  const offline = !online;

  if (account.isPending) {
    return (
      <ScreenScaffold
        kind="pushed"
        measure="form"
        className="account"
        testId="account-screen"
        title="账号与安全"
        onBack={back}
        state={<PageState state="loading" silent />}
      >
        {null}
      </ScreenScaffold>
    );
  }
  if (account.isError || !data || recovery === null) {
    return (
      <ScreenScaffold
        kind="pushed"
        measure="form"
        className="account"
        testId="account-screen"
        title="账号与安全"
        onBack={back}
        state={
          <PageState
            state="error"
            error={account.error}
            actionLabel="重试"
            onAction={() => void account.refetch()}
            secondaryActionLabel="返回家庭设置"
            onSecondaryAction={back}
          />
        }
      >
        {null}
      </ScreenScaffold>
    );
  }

  /** 打开风险横幅的唯一动作；不可完成时横幅不渲染 CTA。 */
  const runRiskAction = () => {
    if (!risk) return;
    if (risk.action === "password") setPasswordOpen(true);
    else if (risk.action === "recovery") setRecoveryOpen(true);
    else if (risk.action === "add-passkey") setAddPasskeyOpen(true);
  };

  /** 执行确认后的写操作；失败回到对应区块就地报错，不静默。 */
  const runConfirm = async () => {
    if (!confirm) return;
    try {
      if (confirm.kind === "session") {
        await revokeSession.mutateAsync(confirm.sessionId);
        setFeedback({ section: "sessions", tone: "notice", text: "该会话已登出" });
      } else if (confirm.kind === "others") {
        const result = await revokeAll.mutateAsync({ keepCurrent: true });
        setFeedback({
          section: "sessions",
          tone: "notice",
          text: `已登出其他 ${result.revoked} 台设备`,
        });
      } else {
        await logout.mutateAsync();
      }
    } catch (failure) {
      setFeedback({
        section: confirm.kind === "logout" ? "page" : "sessions",
        tone: "error",
        text: describeAuthError(failure),
      });
    } finally {
      setConfirm(null);
    }
  };

  const confirmCopy = (() => {
    if (!confirm) return null;
    if (confirm.kind === "session") {
      return {
        title: `登出 ${confirm.deviceName} 的这个会话？`,
        description: "该会话会立即失效，需要重新登录才能再次使用；当前设备不受影响。",
        confirmLabel: "登出该会话",
        testId: "account-confirm-session",
      };
    }
    if (confirm.kind === "others") {
      return {
        title: `登出其他 ${confirm.count} 个会话？`,
        description: `当前设备会保留；其他 ${confirm.count} 个会话需要重新登录。此操作无法撤销。`,
        confirmLabel: "登出其他设备",
        testId: "account-confirm-others",
      };
    }
    return {
      title: "退出登录？",
      description: "退出后需要重新输入密码或使用 Passkey 才能进入家庭；不会删除任何数据。",
      confirmLabel: "退出登录",
      testId: "account-confirm-logout",
    };
  })();

  const isSectionsPending = revokeSession.isPending || revokeAll.isPending;
  const passkeyViews = passkeys.map((passkey) => passkeyView(passkey, timeOptions));

  return (
    <ScreenScaffold
      kind="pushed"
      measure="form"
      className="account"
      testId="account-screen"
      title="账号与安全"
      onBack={back}
    >
      {offline && (
        <section
          className={panelStyles.offline}
          role="status"
          data-testid="account-offline"
        >
          <Icon name="wave" size={16} strokeWidth={2} />
          <span>
            离线 · 只读：登出设备、生成恢复码与退出登录需要联网；账号信息仍可查看。
          </span>
        </section>
      )}

      {statusNotice && (
        <section
          className={panelStyles.notice}
          data-tone={statusNotice.tone}
          role="status"
          data-testid="account-status-notice"
        >
          <Icon name="shield" size={16} strokeWidth={2} />
          <span>{statusNotice.text}</span>
        </section>
      )}

      {risk && (
        <section
          className={panelStyles.risk}
          data-tone={risk.tone}
          data-testid="account-readiness"
          role="status"
          aria-label="账号安全提醒"
        >
          <div className={panelStyles.riskHead}>
            <Icon name="shield" size={16} strokeWidth={2} />
            <span className={panelStyles.riskTitle}>{risk.title}</span>
          </div>
          <p className={panelStyles.riskText}>{risk.description}</p>
          {risk.action && risk.actionLabel && (
            <Button
              variant="primary"
              size="sm"
              onClick={runRiskAction}
              testId="account-readiness-action"
            >
              {risk.actionLabel}
            </Button>
          )}
        </section>
      )}

      <CardSection title="账号" variant="panel" testId="account-identity">
        <div className={panelStyles.identity}>
          <div className={panelStyles.identityHead}>
            <div className={panelStyles.identityNames}>
              <span className={panelStyles.displayName} data-testid="account-display-name">
                {data.user.displayName}
              </span>
              <span className={panelStyles.loginIdRow}>
                <span className={panelStyles.loginId} data-testid="account-login-id">
                  {data.user.loginId}
                </span>
                <LinkButton
                  onClick={() => copyLoginId(data.user.loginId)}
                  testId="account-copy-login-id"
                  ariaLabel="复制用户名"
                >
                  {copied ? "已复制" : "复制用户名"}
                </LinkButton>
              </span>
            </div>
            <Icon name="lock" size={16} strokeWidth={2} />
          </div>
          <p className={panelStyles.hint}>
            用户名只有你和管理员能看到；管理员可以帮你修改。账号属于你，不属于家庭。
          </p>
          <dl className={panelStyles.meta}>
            <div>
              <dt>家庭</dt>
              <dd>{data.family?.name ?? "尚未加入家庭"}</dd>
            </div>
            <div>
              <dt>创建时间</dt>
              <dd>{formatDateTime(data.user.createdAt, timeZone)}</dd>
            </div>
            <div>
              <dt>上次登录</dt>
              <dd data-testid="account-last-login">
                {data.user.lastLoginAt
                  ? formatDateTime(data.user.lastLoginAt, timeZone)
                  : "从未登录"}
              </dd>
            </div>
            <div>
              <dt>家庭时区</dt>
              <dd>{timeZone ? timezoneDisplayLabel(timeZone) : "未设置"}</dd>
            </div>
          </dl>
          <p className={panelStyles.hint}>
            时间按家庭时区展示；「上次登录」指最近一次新登录，不含当前会话的活跃时间。
          </p>
          <InlineFeedback feedback={feedback?.section === "page" ? feedback : null} />
        </div>
      </CardSection>

      <CardSection title="登录方式" testId="account-methods">
        <div className={panelStyles.methodBlock} data-testid="account-password">
          <div className={panelStyles.row}>
            <span className={panelStyles.rowIcon} aria-hidden="true">
              <Icon name="lock" size={16} strokeWidth={2} />
            </span>
            <span className={panelStyles.rowBody}>
              <span className={panelStyles.rowTitle}>
                {data.passwordSet ? "密码已设置" : "尚未设置密码"}
              </span>
              <span className={panelStyles.rowCaption}>
                {data.passwordSet
                  ? "用户名 + 密码可在新手机 / 电脑登录；修改后其他设备会退出登录"
                  : "新设备可用 Passkey、恢复码或扫码登录"}
              </span>
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setPasswordOpen(true)}
              testId="account-password-action"
            >
              {data.passwordSet ? "修改密码" : "设置密码"}
            </Button>
          </div>
          <InlineFeedback feedback={feedback?.section === "password" ? feedback : null} />
        </div>

        <div className={panelStyles.methodBlock} data-testid="account-passkeys">
          <div className={panelStyles.subhead}>
            <span className={panelStyles.subTitle}>Passkey</span>
            <span className={panelStyles.subHint}>{passkeys.length} 个</span>
            {passkeys.length > 0 && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setAddPasskeyOpen(true)}
                testId="account-add-passkey"
              >
                添加 Passkey
              </Button>
            )}
          </div>
          {passkeys.length === 0 ? (
            <div className={panelStyles.empty} data-testid="account-passkeys-empty">
              <span className={panelStyles.emptyTitle}>还没有 Passkey</span>
              <span className={panelStyles.emptyText}>
                添加后可用面容 / 指纹登录；是否可跨设备使用取决于认证器是否支持云同步。
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setAddPasskeyOpen(true)}
                testId="account-add-passkey"
              >
                添加 Passkey
              </Button>
            </div>
          ) : (
            <div className={panelStyles.rows}>
              {passkeyViews.map((view) => (
                <ListRow
                  key={view.id}
                  leading={
                    <span className="list-row__icon" aria-hidden="true">
                      <Icon name="faceid" size={16} strokeWidth={2} />
                    </span>
                  }
                  title={view.title}
                  caption={`${view.typeLabel} · ${view.syncLabel} · ${
                    view.lastUsedAt ? `最近使用 ${view.lastUsedLabel}` : "尚未使用"
                  }${view.needsName ? " · 尚未命名" : ""}`}
                  trailing={
                    <span className={panelStyles.rowActions}>
                      <LinkButton
                        onClick={() =>
                          setRenameTarget(
                            passkeys.find((passkey) => passkey.id === view.id) ?? null,
                          )
                        }
                        ariaLabel={`重命名 ${view.title}`}
                      >
                        {view.needsName ? "命名" : "重命名"}
                      </LinkButton>
                      <LinkButton
                        tone="danger"
                        onClick={() =>
                          setRemoveTarget(
                            passkeys.find((passkey) => passkey.id === view.id) ?? null,
                          )
                        }
                        ariaLabel={`移除 ${view.title}`}
                      >
                        移除
                      </LinkButton>
                    </span>
                  }
                />
              ))}
            </div>
          )}
          <InlineFeedback feedback={feedback?.section === "passkeys" ? feedback : null} />
        </div>
      </CardSection>

      <CardSection title="登录设备" testId="account-sessions">
        <AccountDeviceSection
          groups={groups}
          totalCount={data.sessions.length}
          otherCount={otherCount}
          pending={isSectionsPending}
          offline={offline}
          failed={false}
          feedback={feedback?.section === "sessions" ? feedback : null}
          onRevokeSession={(sessionId, deviceName) =>
            setConfirm({ kind: "session", sessionId, deviceName })
          }
          onRevokeOthers={() => setConfirm({ kind: "others", count: otherCount })}
          onRetry={() => void account.refetch()}
        />
      </CardSection>

      <CardSection
        title="恢复码"
        testId="account-recovery"
        action={
          <Button
            variant="secondary"
            size="sm"
            disabled={!canRotate || offline}
            title={
              offline
                ? "当前离线，生成恢复码需要联网"
                : !canRotate
                  ? "需要先设置密码或使用可用恢复码验证身份"
                  : undefined
            }
            onClick={() => setRecoveryOpen(true)}
            testId="account-recovery-action"
          >
            生成新恢复码
          </Button>
        }
      >
        <div className={panelStyles.recoveryRow}>
          <span className={panelStyles.rowIcon} aria-hidden="true">
            <Icon name="shield" size={16} strokeWidth={2} />
          </span>
          <span className={panelStyles.rowBody}>
            <span className={panelStyles.rowTitle} data-testid="account-recovery-count">
              {recovery.title}
            </span>
            <span className={panelStyles.rowCaption}>{recovery.description}</span>
          </span>
        </div>
        {recovery.warning && (
          <p
            className={panelStyles.warning}
            data-tone={recovery.warning.tone}
            data-testid="account-recovery-warning"
            role={recovery.warning.tone === "danger" ? "alert" : "status"}
          >
            {recovery.warning.text}
          </p>
        )}
        <InlineFeedback feedback={feedback?.section === "recovery" ? feedback : null} />
      </CardSection>

      <CardSection title="其他登录方式" testId="account-pair">
        <div className={panelStyles.row} data-testid="account-pair-row">
          <span className={panelStyles.rowIcon} aria-hidden="true">
            <Icon name="qr" size={16} strokeWidth={2} />
          </span>
          <span className={panelStyles.rowBody}>
            <span className={panelStyles.rowTitle}>扫码登录电脑</span>
            <span className={panelStyles.rowCaption}>
              电脑上打开登录二维码后，用这台手机扫码即可登录；与「扫标签找位置」不是同一件事。
            </span>
          </span>
          <LinkButton tone="accent" onClick={() => navigate("/pair")} testId="account-pair-scan">
            扫一扫
          </LinkButton>
        </div>
      </CardSection>

      <CardSection title="危险区" testId="account-danger">
        <div className={panelStyles.row} data-testid="account-logout-row">
          <span className={panelStyles.rowBody}>
            <span className={panelStyles.rowTitle}>退出登录</span>
            <span className={panelStyles.rowCaption}>
              退出后需要重新输入密码或使用 Passkey 才能进入家庭；不会删除任何数据。
              {offline ? "当前离线，退出登录需要联网。" : ""}
            </span>
          </span>
          <LinkButton
            tone="danger"
            disabled={offline}
            onClick={() => setConfirm({ kind: "logout" })}
            testId="account-logout"
          >
            退出登录
          </LinkButton>
        </div>
        <InlineFeedback feedback={feedback?.section === "page" ? feedback : null} />
      </CardSection>

      <ChangePasswordSheet
        open={passwordOpen && data.passwordSet}
        onClose={() => setPasswordOpen(false)}
        onFeedback={(next) => setFeedback(next ? { ...next, section: "password" } : null)}
      />
      <SetPasswordSheet
        open={passwordOpen && !data.passwordSet}
        hasPasskeys={passkeys.length > 0}
        onClose={() => setPasswordOpen(false)}
        onFeedback={(next) => setFeedback(next ? { ...next, section: "password" } : null)}
      />
      <AddPasskeySheet
        open={addPasskeyOpen}
        hasPassword={data.passwordSet}
        hasPasskeys={passkeys.length > 0}
        onClose={() => setAddPasskeyOpen(false)}
        onFeedback={(next) => setFeedback(next ? { ...next, section: "passkeys" } : null)}
      />
      <RenamePasskeySheet
        target={renameTarget}
        onClose={() => setRenameTarget(null)}
        onFeedback={(next) => setFeedback(next ? { ...next, section: "passkeys" } : null)}
      />
      <RemovePasskeySheet
        target={removeTarget}
        onClose={() => setRemoveTarget(null)}
        onFeedback={(next) => setFeedback(next ? { ...next, section: "passkeys" } : null)}
      />
      <RecoveryCodesSheet
        open={recoveryOpen}
        hasPassword={data.passwordSet}
        onClose={() => setRecoveryOpen(false)}
        onFeedback={(next) => setFeedback(next ? { ...next, section: "recovery" } : null)}
      />
      {confirmCopy && (
        <ConfirmFlow
          open={confirm !== null}
          title={confirmCopy.title}
          description={confirmCopy.description}
          confirmLabel={confirmCopy.confirmLabel}
          tone="danger"
          surface="auto"
          portalTarget=".app"
          onConfirm={runConfirm}
          onClose={() => setConfirm(null)}
          testId={confirmCopy.testId}
        />
      )}
    </ScreenScaffold>
  );
}
