/**
 * 家庭设置页 `/family/settings`：五个设置选项卡的独立页面。
 *
 * 职责：页面骨架（返回、标题、页签与栏目容器）、`?tab=` 深链恢复、未保存草稿的
 * 页签标记、离开确认与全局反馈；各栏目的草稿/保存由对应面板组件负责。
 * 边界：不在此页写账号安全表单（跳转 `/account`）、不展开家庭首页内容、不做写请求；
 * 账号与安全栏的归属操作复用 feature 组件。
 * 依赖方向：`features/family` 面板与纯逻辑 + 共享骨架/页签；不依赖其它页面。
 *
 * 关键不变量：
 * - 五个栏目始终挂载，切换只换可见性，草稿不随页签切换丢失；
 * - 每个栏目独立保存，只有当前栏目出现保存条；
 * - 离开页面（返回按钮）时若有未保存修改，只出现一次确认 Sheet；
 * - 只读角色的控件禁用并每栏只出现一条原因。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { PageState } from "../app/states/PageState";
import { useSession } from "../app/providers/SessionProvider";
import { ConfirmDialog } from "../components/layout/ConfirmDialog";
import { ScreenScaffold } from "../components/layout";
import { Icon } from "../lib/icons";
import { useOnlineStatus } from "../lib/use-online-status";
import { useApp } from "../store";
import { usePlatformBack, usePlatformNavigate } from "../platform/usePlatformNavigate";
import { sessionRole } from "../features/session/model";
import { canManageFamily } from "../features/family/model";
import { useFamilyMembersQuery, useFamilyQuery } from "../features/family/queries";
import {
  FAMILY_SETTINGS_TABS,
  familySettingsTabHref,
  resolveFamilySettingsTab,
  type AppearanceDraft,
  type FamilySettingsTabId,
} from "../features/family/settings-model";
import { FamilyFeedbackBar, type FamilyFeedback } from "../features/family/components/FamilyFeedbackBar";
import { SettingsTabs } from "../features/family/components/SettingsTabs";
import { SettingsAccountPanel } from "../features/family/components/SettingsAccountPanel";
import { SettingsAiPanel } from "../features/family/components/SettingsAiPanel";
import { SettingsAppearancePanel } from "../features/family/components/SettingsAppearancePanel";
import { SettingsBasicPanel } from "../features/family/components/SettingsBasicPanel";
import { SettingsDataPanel } from "../features/family/components/SettingsDataPanel";

type DirtyTabs = Record<FamilySettingsTabId, boolean>;

const INITIAL_DIRTY: DirtyTabs = {
  basic: false,
  appearance: false,
  ai: false,
  security: false,
  data: false,
};

/** 家庭设置页根组件。 */
export function FamilySettingsScreen() {
  const [searchParams] = useSearchParams();
  const tab = resolveFamilySettingsTab(searchParams.get("tab"));
  const { session } = useSession();
  const role = sessionRole(session);
  const canManage = canManageFamily(role);
  const familyQuery = useFamilyQuery();
  const membersQuery = useFamilyMembersQuery();
  const back = usePlatformBack("/family");
  const platformNavigate = usePlatformNavigate();
  const online = useOnlineStatus();
  const [dirtyTabs, setDirtyTabs] = useState<DirtyTabs>(INITIAL_DIRTY);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  /** 被未保存修改拦截的目标地址；null 表示离开动作是「返回」。 */
  const [pendingTarget, setPendingTarget] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<FamilyFeedback | null>(null);
  const family = familyQuery.data?.family;
  const members = useMemo(() => membersQuery.data?.items ?? [], [membersQuery.data]);
  const anyDirty = Object.values(dirtyTabs).some(Boolean);

  /** 每个栏目的脏标记回调保持稳定，避免子面板 effect 每次渲染重复上报。 */
  const dirtyHandlers = useMemo(
    () =>
      Object.fromEntries(
        FAMILY_SETTINGS_TABS.map((entry) => [
          entry.id,
          (dirty: boolean) =>
            setDirtyTabs((current) =>
              current[entry.id] === dirty ? current : { ...current, [entry.id]: dirty },
            ),
        ]),
      ) as Record<FamilySettingsTabId, (dirty: boolean) => void>,
    [],
  );

  const tabs = useMemo(
    () =>
      FAMILY_SETTINGS_TABS.map((entry) => ({
        ...entry,
        href: familySettingsTabHref(entry.id),
      })),
    [],
  );

  const refetchFamily = familyQuery.refetch;
  /** 409 冲突后重新读取家庭最新数据；失败时返回 undefined，由栏目给出错误提示。 */
  const reloadFamily = useCallback(async () => {
    const result = await refetchFamily();
    return result.data?.family;
  }, [refetchFamily]);

  // 外观是家庭共享设置：进入设置页时套用服务端保存值；未保存预览不会被外部刷新覆盖。
  const appearanceDirty = dirtyTabs.appearance;
  useEffect(() => {
    if (!family || appearanceDirty) return;
    useApp.setState({
      mood: family.settings.appearance.mood,
      glassLevel: family.settings.appearance.glass,
      reduceMotion: family.settings.appearance.reduceMotion,
    });
  }, [family, appearanceDirty]);

  const previewAppearance = useCallback((draft: AppearanceDraft) => {
    useApp.setState({
      mood: draft.mood,
      glassLevel: draft.glass,
      reduceMotion: draft.reduceMotion,
    });
  }, []);

  /** 放弃修改或离开时把外观预览回落到服务端保存值。 */
  const revertAppearancePreview = useCallback(() => {
    if (!family) return;
    useApp.setState({
      mood: family.settings.appearance.mood,
      glassLevel: family.settings.appearance.glass,
      reduceMotion: family.settings.appearance.reduceMotion,
    });
  }, [family]);

  // 刷新/关闭页面时提示未保存修改（SPA 内返回按钮由 requestBack 处理）。
  useEffect(() => {
    if (!anyDirty) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [anyDirty]);

  const requestBack = () => {
    if (anyDirty) {
      setPendingTarget(null);
      setLeaveConfirmOpen(true);
      return;
    }
    back();
  };

  /**
   * 栏目内的跳转（回收站/安装/我的账号）同样受未保存修改保护。
   *
   * @returns true 表示已拦截并弹出确认，调用方需要阻止默认导航。
   */
  const requestNavigate = (to: string): boolean => {
    if (!anyDirty) return false;
    setPendingTarget(to);
    setLeaveConfirmOpen(true);
    return true;
  };

  const openAccount = () => {
    if (!requestNavigate("/account")) platformNavigate("/account");
  };

  /**
   * 放弃修改并显式离开。
   *
   * 为什么不用 history.back：设置页可能由深链/新窗口打开，历史栈里未必有可预期的上一页；
   * 页签虽然已改 replace，但「离开」必须是确定的父页（`/family`）或用户已选择的目标。
   * 同时清空各栏 dirty 与外观预览，避免面板仍挂载时圆点残留、再次触发确认。
   */
  const discardAndLeave = () => {
    revertAppearancePreview();
    setDirtyTabs(INITIAL_DIRTY);
    setLeaveConfirmOpen(false);
    const target = pendingTarget;
    setPendingTarget(null);
    platformNavigate(target ?? "/family", { replace: true });
  };

  if (familyQuery.isPending || membersQuery.isPending) {
    return (
      <ScreenScaffold
        kind="pushed"
        measure="form"
        className="family-settings"
        testId="family-settings-screen"
        title="家庭设置"
        onBack={requestBack}
        state={<PageState state="loading" silent />}
      >
        {null}
      </ScreenScaffold>
    );
  }

  if (familyQuery.isError || membersQuery.isError) {
    return (
      <ScreenScaffold
        kind="pushed"
        measure="form"
        className="family-settings"
        testId="family-settings-screen"
        title="家庭设置"
        onBack={() => back()}
        state={
          <PageState
            state="error"
            error={familyQuery.error ?? membersQuery.error}
            actionLabel="重试"
            onAction={() => {
              void familyQuery.refetch();
              void membersQuery.refetch();
            }}
            secondaryActionLabel="返回家庭"
            onSecondaryAction={() => back()}
          />
        }
      >
        {null}
      </ScreenScaffold>
    );
  }

  if (!family) {
    return (
      <ScreenScaffold
        kind="pushed"
        measure="form"
        className="family-settings"
        testId="family-settings-screen"
        title="家庭设置"
        onBack={() => back()}
        state={
          <PageState
            state="empty"
            title="还没有家庭"
            description="当前账号尚未加入家庭。"
            actionLabel="返回家庭"
            onAction={() => back()}
          />
        }
      >
        {null}
      </ScreenScaffold>
    );
  }

  return (
    <ScreenScaffold
      kind="pushed"
      measure="form"
      className="family-settings"
      testId="family-settings-screen"
      title="家庭设置"
      subtitle="修改后同步给所有成员"
      onBack={requestBack}
    >
      <FamilyFeedbackBar feedback={feedback} />

      {!online && (
        <div
          className="inline-feedback inline-feedback--notice"
          role="status"
          data-testid="family-settings-offline"
        >
          <Icon name="globe" size={14} strokeWidth={2} />
          <span>当前离线：设置可以查看，保存需要联网；恢复网络后再保存。</span>
        </div>
      )}

      <div className="settings-layout">
        <div className="settings-tabs-column">
          <SettingsTabs
            tabs={tabs}
            value={tab}
            dirty={dirtyTabs}
            ariaLabel="家庭设置栏目"
            testId="family-settings-tabs"
          />
          {anyDirty && (
            <p className="t-caption t-secondary settings-tabs__legend" data-testid="settings-dirty-legend">
              圆点表示该栏目有未保存的修改
            </p>
          )}
        </div>
        <div className="settings-panels">
          {FAMILY_SETTINGS_TABS.map((entry) => (
            <div
              key={entry.id}
              role="tabpanel"
              id={`settings-panel-${entry.id}`}
              aria-labelledby={`settings-tab-${entry.id}`}
              hidden={entry.id !== tab}
              data-testid={`settings-tabpanel-${entry.id}`}
            >
              {entry.id === "basic" && (
                <SettingsBasicPanel
                  family={family}
                  canManage={canManage}
                  onDirtyChange={dirtyHandlers.basic}
                  reloadFamily={reloadFamily}
                />
              )}
              {entry.id === "appearance" && (
                <SettingsAppearancePanel
                  family={family}
                  canManage={canManage}
                  onDirtyChange={dirtyHandlers.appearance}
                  onPreview={previewAppearance}
                  reloadFamily={reloadFamily}
                />
              )}
              {entry.id === "ai" && (
                <SettingsAiPanel
                  family={family}
                  members={members}
                  canManage={canManage}
                  onDirtyChange={dirtyHandlers.ai}
                  reloadFamily={reloadFamily}
                />
              )}
              {entry.id === "security" && (
                <SettingsAccountPanel
                  role={role}
                  members={members}
                  onFeedback={setFeedback}
                  onOpenAccount={openAccount}
                />
              )}
              {entry.id === "data" && (
                <SettingsDataPanel canManage={canManage} onNavigate={requestNavigate} />
              )}
            </div>
          ))}
        </div>
      </div>

      <ConfirmDialog
        open={leaveConfirmOpen}
        title="放弃未保存的修改？"
        confirmLabel="放弃并离开"
        cancelLabel="继续编辑"
        tone="danger"
        portalTarget=".app"
        testId="family-settings-leave-confirm"
        description={
          <div>
            <p className="inline-hint">
              这些修改还没保存，离开后会丢失；要保留的话，先回到对应栏目点「保存设置」。
            </p>
            <p className="t-caption t-tertiary">
              <Icon name="shield" size={13} strokeWidth={2} /> 已保存的内容不受影响。
            </p>
          </div>
        }
        onConfirm={discardAndLeave}
        onCancel={() => {
          setLeaveConfirmOpen(false);
          setPendingTarget(null);
        }}
      />
    </ScreenScaffold>
  );
}
