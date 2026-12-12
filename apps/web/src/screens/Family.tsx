/**
 * 家庭页 `/family`：家庭首页只保留三块信息。
 *
 * 结构：家庭身份卡（含「空间」入口摘要，房间/柜子/物品只在有值时显示）→
 * 成员管理卡（成员数只在这里与标题成组出现一次）→ 设置入口卡。
 * 设置表单全部收进 `/family/settings` 的选项卡；账号安全只在 `/account`，
 * 本页不再出现账号就绪提示，也不复制密码/Passkey 状态。
 *
 * 分层：本页只编排查询、区块顺序与外观同步；成员/邀请交互在
 * `features/family/components/MembersInvitationsSection`，纯规则在 `features/family/model`。
 * 权限：成员卡对非管理员禁用邀请并给一句原因，成员行仍可打开查看；
 * 写失败用行内反馈，不弹全局遮挡。
 */
import { useEffect, useState } from "react";

import { PageHeader, ScreenScaffold } from "../components/layout";
import { useSession } from "../app/providers/SessionProvider";
import { usePlatformNavigate } from "../platform/usePlatformNavigate";
import { PageState } from "../app/states/PageState";
import { useApp } from "../store";
import { sessionRole } from "../features/session/model";
import { canManageFamily } from "../features/family/model";
import { useHomeSummaryQuery } from "../features/home/queries";
import { useFamilyMembersQuery, useFamilyQuery } from "../features/family/queries";
import { FamilyFeedbackBar, type FamilyFeedback } from "../features/family/components/FamilyFeedbackBar";
import { FamilyIdentityCard } from "../features/family/components/FamilyIdentityCard";
import { InviteSheet } from "../features/family/components/InviteSheet";
import { MembersInvitationsSection } from "../features/family/components/MembersInvitationsSection";
import { SettingsEntryCard } from "../features/family/components/SettingsEntryCard";

/** 家庭首页根组件。 */
export function FamilyScreen() {
  const navigate = usePlatformNavigate();
  const { session } = useSession();
  const role = sessionRole(session);
  const canManage = canManageFamily(role);
  const familyQuery = useFamilyQuery();
  const membersQuery = useFamilyMembersQuery();
  // 空间摘要与首页同源：复用 /home/summary 的聚合口径，不在本页重算，也不在客户端补 0。
  const homeSummary = useHomeSummaryQuery();
  const counts = homeSummary.data?.counts;
  const [feedback, setFeedback] = useState<FamilyFeedback | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);

  const family = familyQuery.data?.family;

  // 外观是家庭共享设置：非管理员也要看到家庭外观；同步到客户端渲染偏好。
  const appearanceKey = family
    ? `${family.settings.appearance.mood}|${family.settings.appearance.glass}|${family.settings.appearance.reduceMotion}`
    : "";
  useEffect(() => {
    if (!family) return;
    useApp.setState({
      mood: family.settings.appearance.mood,
      glassLevel: family.settings.appearance.glass,
      reduceMotion: family.settings.appearance.reduceMotion,
    });
  }, [appearanceKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // 成功类反馈自动消失；错误保留到用户下一次操作。
  useEffect(() => {
    if (!feedback || feedback.tone === "error") return;
    const timer = window.setTimeout(() => setFeedback(null), 3000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  if (familyQuery.isPending || membersQuery.isPending) {
    return (
      <ScreenScaffold
        kind="tab"
        measure="form"
        className="family"
        testId="family-screen"
        state={<PageState state="loading" silent />}
      >
        {null}
      </ScreenScaffold>
    );
  }

  if (familyQuery.isError || membersQuery.isError) {
    return (
      <ScreenScaffold
        kind="tab"
        measure="form"
        className="family"
        testId="family-screen"
        state={
          <PageState
            state="error"
            error={familyQuery.error ?? membersQuery.error}
            actionLabel="重试"
            onAction={() => {
              void familyQuery.refetch();
              void membersQuery.refetch();
            }}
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
        kind="tab"
        measure="form"
        className="family"
        testId="family-screen"
        state={
          <PageState
            state="empty"
            title="还没有家庭"
            description="当前账号尚未加入家庭，请联系家庭管理员邀请你。"
          />
        }
      >
        {null}
      </ScreenScaffold>
    );
  }

  const members = membersQuery.data?.items ?? [];

  return (
    <ScreenScaffold
      kind="tab"
      measure="form"
      className="family"
      testId="family-screen"
      header={<PageHeader className="family-page-head" density="regular" title="家庭" />}
    >
      <FamilyFeedbackBar feedback={feedback} />

      <div className="family-layout">
        <FamilyIdentityCard
          family={family}
          members={members}
          counts={counts}
          onOpenSpaces={() => navigate("/spaces")}
        />

        <MembersInvitationsSection
          role={role}
          members={members}
          canManage={canManage}
          onFeedback={setFeedback}
          onInvite={() => setInviteOpen(true)}
        />

        <SettingsEntryCard />
      </div>

      <InviteSheet
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        onFeedback={setFeedback}
      />
    </ScreenScaffold>
  );
}
