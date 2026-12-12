/**
 * 管理台「工作区设置」视图：本机偏好（表格密度）+ 家庭共享外观 + 账号/会话信息 + 版本。
 *
 * 数据与语义复用：
 * - 密度：`app/density.ts`（localStorage `guiwei-admin`，与壳层/表格同一来源）；
 * - 外观（视觉方向/玻璃强度/减少动态）：家庭共享设置（BR-104）。读取 `useFamilyQuery()`
 *   的 `family.settings.appearance`，用既有 `AppearanceSection` 与 `usePatchFamilyMutation` 写服务端，
 *   并把外观同步到管理台本机偏好（`app/admin-preferences` 负责写 `documentElement.dataset`）；
 * - 会话信息：`useSession()`（`/auth/session` 唯一来源）；退出登录：`features/session` 的既有 mutation；
 * - 版本信息：只使用 `import.meta.env` 的非敏感项。
 *
 * 边界：不提供家庭名/时区/提醒阈值等家庭设置写入口（属于客户端家庭页）；不展示令牌、Cookie。
 */
import { useCallback, useEffect, useMemo, useState } from "react";

import { Icon } from "../../../lib/icons";
import { MetaRow } from "../../../components/Bits";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { Segmented } from "../../../components/Overlays";
import { Banner } from "../../../components/layout/Banner";
import { Button } from "../../../components/ui";
import styles from "../../../components/screens/AdminSettings.module.css";
import { PageState } from "../../../app/states/PageState";
import {
  adminToast,
  useAdminStatus,
  useRegisterAdminCommands,
} from "../../app/admin-runtime";
import {
  ADMIN_DENSITY_OPTIONS,
  useAdminDensity,
  type AdminDensity,
} from "../../app/density";
import {
  applyAdminAppearance,
  readAdminPreferences,
  updateAdminPreferences,
} from "../../app/admin-preferences";
import { useSession } from "../../../app/providers/SessionProvider";
import { useOnlineStatus } from "../../../data/index";
import { describeAdminError } from "../../../features/admin/model";
import { useFamilyQuery } from "../../../features/family/queries";
import { AppearanceSection } from "../../../features/family/components/FamilySections";
import { can } from "../../../features/session/model";
import { useLogoutMutation } from "../../../features/session/queries";
import {
  accountInfoLines,
  APPEARANCE_SHARED_NOTE,
  buildInfo,
  buildVersionText,
  DENSITY_LOCAL_NOTE,
  LOGOUT_NOTE,
} from "./model";
import "../../styles/views/settings.css";

/** 行内反馈。 */
interface SettingsFeedback {
  tone: "error" | "notice";
  text: string;
}

/** 工作区设置视图。 */
export default function SettingsView() {
  const { session } = useSession();
  const familyQuery = useFamilyQuery();
  const logout = useLogoutMutation();
  const online = useOnlineStatus();
  const { density, setDensity } = useAdminDensity();
  const [feedback, setFeedback] = useState<SettingsFeedback | null>(null);
  const [logoutOpen, setLogoutOpen] = useState(false);

  const family = familyQuery.data?.family;
  const canManage = can(session, "admin");
  const build = useMemo(() => buildInfo(), []);
  const accountLines = useMemo(() => accountInfoLines(session), [session]);

  /** 家庭外观 → 管理台本机外观偏好（同一份家庭设置，不新建第二套来源）。 */
  const syncFamilyAppearance = useCallback(() => {
    if (!family) return;
    const appearance = family.settings.appearance;
    const current = readAdminPreferences().appearance;
    const next = {
      mood: appearance.mood,
      glass: appearance.glass,
      reduceMotion: appearance.reduceMotion ? ("reduce" as const) : ("system" as const),
    };
    if (
      current.mood === next.mood &&
      current.glass === next.glass &&
      current.reduceMotion === next.reduceMotion
    ) {
      // 偏好未变化也要确保根节点数据集已应用（首次进入设置页/刷新后）。
      applyAdminAppearance();
      return;
    }
    updateAdminPreferences({ appearance: next });
  }, [family]);

  useEffect(() => {
    syncFamilyAppearance();
  }, [syncFamilyAppearance]);

  const refresh = useCallback(() => {
    setFeedback(null);
    void familyQuery.refetch();
  }, [familyQuery]);

  const runLogout = useCallback(() => {
    if (!online) {
      setLogoutOpen(false);
      setFeedback({ tone: "error", text: "当前离线，退出登录需要联网。" });
      return;
    }
    logout.mutate(undefined, {
      onSuccess: () => {
        setLogoutOpen(false);
        adminToast.success("已退出登录", "管理台将回到登录引导。");
      },
      onError: (error) => {
        const text = describeAdminError(error);
        setLogoutOpen(false);
        setFeedback({ tone: "error", text });
        adminToast.error("退出登录失败", text);
      },
    });
  }, [logout, online]);

  useRegisterAdminCommands(
    useMemo(
      () => [
        {
          id: "refresh",
          label: "刷新家庭设置",
          group: "操作",
          icon: "history" as const,
          keywords: "刷新 家庭 设置 外观",
          run: refresh,
        },
      ],
      [refresh],
    ),
  );

  useAdminStatus(
    useMemo(
      () => ({
        count: `表格密度：${ADMIN_DENSITY_OPTIONS.find((option) => option.value === density)?.label ?? density}`,
        loading: familyQuery.isFetching,
        sync: !online ? "offline" : undefined,
      }),
      [density, familyQuery.isFetching, online],
    ),
  );

  if (familyQuery.isPending) {
    return (
      <div className="adm-view adm-settings" data-testid="admin-view-settings" data-admin-view="settings">
        <PageState state="loading" title="正在加载设置" description="读取家庭外观与账号信息。" />
      </div>
    );
  }

  if (familyQuery.isError) {
    return (
      <div className="adm-view adm-settings" data-testid="admin-view-settings" data-admin-view="settings">
        <PageState
          state="error"
          error={familyQuery.error}
          title="家庭设置加载失败"
          actionLabel="重试"
          onAction={refresh}
        />
      </div>
    );
  }

  return (
    <div className="adm-view adm-settings" data-testid="admin-view-settings" data-admin-view="settings">
      <div className="adm-view-head">
        <div className="adm-view-head__copy">
          <h2 className="adm-view-head__title">偏好与账号</h2>
          <p className="adm-view-head__caption">
            表格密度是本机偏好；外观与减少动态是家庭共享设置；账号与版本信息只读。
          </p>
        </div>
        <div className="adm-view-head__actions">
          <Button variant="ghost" size="sm" onClick={refresh} testId="admin-settings-refresh">
            <Icon name="history" size={14} strokeWidth={2} />
            刷新
          </Button>
        </div>
      </div>

      {!online && (
        <div className="adm-inline-notice" data-testid="admin-offline">
          离线 · 只读 — 本机偏好可以修改，家庭共享外观的保存与退出登录需要联网。
        </div>
      )}

      {feedback && (
        <Banner
          icon={feedback.tone === "error" ? "close" : "check"}
          title={feedback.tone === "error" ? "操作失败" : "操作结果"}
          caption={feedback.text}
          role={feedback.tone === "error" ? "alert" : "status"}
          testId="admin-settings-feedback"
        />
      )}

      <div className="adm-settings__body" data-testid="admin-settings">
      <section className="card adm-settings__panel" aria-label="表格密度" data-testid="admin-settings-density">
        <header className="adm-settings__panel-head">
          <div>
            <h3 className={`adm-settings__panel-title ${styles.panelTitle}`}>表格密度</h3>
            <p className={`adm-settings__hint ${styles.hint}`}>{DENSITY_LOCAL_NOTE}</p>
          </div>
          <Segmented<AdminDensity>
            options={ADMIN_DENSITY_OPTIONS.map((option) => ({ ...option }))}
            value={density}
            onChange={(next) => {
              setDensity(next);
              setFeedback({ tone: "notice", text: `表格密度已切换为${next === "compact" ? "紧凑" : next === "comfortable" ? "舒适" : "标准"}。` });
            }}
          />
        </header>
        <p className={`adm-settings__hint ${styles.hint}`}>
          密度只改变表格行高与字号；筛选栏、Inspector 与列宽不受影响，切换会立即写入本机偏好。
        </p>
      </section>

      {family ? (
        <div className="adm-settings__appearance" data-testid="admin-settings-appearance">
          <AppearanceSection
            family={family}
            canManage={canManage}
            onFeedback={(next) => {
              if (!next) return;
              setFeedback({ tone: next.tone === "error" ? "error" : "notice", text: next.text });
            }}
            onLocalAppearance={(appearance) => {
              // 先本机即时生效，服务端 PATCH 由 AppearanceSection 内部提交；失败时反馈条提示。
              updateAdminPreferences({
                appearance: {
                  mood: appearance.mood,
                  glass: appearance.glass,
                  reduceMotion: appearance.reduceMotion ? "reduce" : "system",
                },
              });
            }}
          />
          <p className={`adm-settings__hint ${styles.hint} state-banner`} role="note">
            <Icon name="globe" size={14} strokeWidth={2} />
            {APPEARANCE_SHARED_NOTE}
          </p>
          {!online && (
            <p className={`adm-settings__hint ${styles.hint}`} data-testid="admin-settings-appearance-offline">
              当前离线：外观修改会失败，请联网后重试；本机密度切换不受影响。
            </p>
          )}
        </div>
      ) : (
        <section className="card adm-settings__panel">
          <p className={`adm-settings__hint ${styles.hint}`}>当前会话没有家庭作用域，外观设置不可用。</p>
        </section>
      )}

      <section className="card adm-settings__panel" aria-label="账号与家庭" data-testid="admin-settings-account">
        <header className="adm-settings__panel-head">
          <div>
            <h3 className={`adm-settings__panel-title ${styles.panelTitle}`}>账号与家庭</h3>
            <p className={`adm-settings__hint ${styles.hint}`}>来自当前会话（只读）；登录凭据与请求信息不在此展示。</p>
          </div>
        </header>
        {accountLines.length === 0 ? (
          <p className={`adm-settings__hint ${styles.hint}`}>会话信息不可用。</p>
        ) : (
          <div className="adm-settings__meta">
            {accountLines.map((line) => (
              <MetaRow key={line.id} label={line.label}>
                <span className={line.id === "session" || line.id === "expires" ? styles.mono : undefined}>
                  {line.value}
                </span>
              </MetaRow>
            ))}
          </div>
        )}
      </section>

      <section className="card adm-settings__panel" aria-label="会话与退出登录" data-testid="admin-settings-session">
        <header className="adm-settings__panel-head">
          <div>
            <h3 className={`adm-settings__panel-title ${styles.panelTitle}`}>会话与退出登录</h3>
            <p className={`adm-settings__hint ${styles.hint}`}>{LOGOUT_NOTE}</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setLogoutOpen(true)}
            disabled={logout.isPending || !online}
            title={!online ? "当前离线，退出登录需要联网" : undefined}
            testId="admin-settings-logout"
          >
            <Icon name="lock" size={14} strokeWidth={2} />
            {logout.isPending ? "正在退出…" : "退出登录"}
          </Button>
        </header>
        <p className={`adm-settings__hint ${styles.hint}`}>
          管理台不提供家庭设置（家庭名/时区/提醒阈值）写入口；这些设置请在客户端家庭页维护。
        </p>
      </section>

      <section className="card adm-settings__panel" aria-label="版本与构建" data-testid="admin-settings-version">
        <header className="adm-settings__panel-head">
          <div>
            <h3 className={`adm-settings__panel-title ${styles.panelTitle}`}>版本与构建</h3>
            <p className={`adm-settings__hint ${styles.hint}`}>只读；不展示登录凭据、Cookie 或内部密钥等敏感信息。</p>
          </div>
        </header>
        <div className="adm-settings__meta">
          <MetaRow label="管理台版本">{buildVersionText(build)}</MetaRow>
          <MetaRow label="服务地址">
            <span className={styles.mono}>{build.apiBase}</span>
          </MetaRow>
          {build.builtAt && (
            <MetaRow label="构建时间">
              <span className={styles.mono}>{build.builtAt}</span>
            </MetaRow>
          )}
        </div>
      </section>
      </div>

      <DesktopDialog
        open={logoutOpen}
        title="退出登录？"
        subtitle="退出后需要重新登录才能进入管理台。"
        onClose={() => setLogoutOpen(false)}
        testId="admin-logout-confirm"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setLogoutOpen(false)}
              testId="admin-dialog-cancel"
            >
              取消
            </Button>
            <Button
              variant="primary"
              onClick={runLogout}
              disabled={logout.isPending || !online}
              title={!online ? "当前离线，退出登录需要联网" : undefined}
              testId="admin-dialog-submit"
            >
              {logout.isPending ? "正在退出…" : "退出登录"}
            </Button>
          </>
        }
      >
        <p className={`adm-settings__hint ${styles.hint}`}>
          退出只影响当前浏览器会话；其他设备上的登录状态不受影响。退出后会清空本机已同步的数据。
        </p>
      </DesktopDialog>
    </div>
  );
}
