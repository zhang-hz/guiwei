/**
 * Labels：标签中心页（`/labels`，E4/E5）。
 *
 * 职责：页面壳（返回/标题/批量打印入口）+ 两页签内容；`?tab=` 可恢复页签。
 * 权限：member 可读；写动作由 LabsCenter 按 canWrite 控制（viewer 只读模板 Sheet）。
 */
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { ScreenScaffold } from "../components/layout/ScreenScaffold";
import { useSession } from "../app/providers/SessionProvider";
import { usePlatformBack } from "../platform/usePlatformNavigate";
import { can } from "../features/session/model";
import { LabelsCenter, type LabelsTab } from "../features/labels/components/LabelsCenter";

/** 标签中心页。 */
export function LabelsScreen() {
  const goBack = usePlatformBack("/");
  const { session } = useSession();
  const canWrite = can(session, "editor");
  const [params, setParams] = useSearchParams();
  const paramTab = params.get("tab") === "records" ? "records" : "templates";
  const [tab, setTab] = useState<LabelsTab>(paramTab);

  useEffect(() => {
    setTab(paramTab);
  }, [paramTab]);

  const changeTab = (next: LabelsTab) => {
    setTab(next);
    const nextParams = new URLSearchParams(params);
    nextParams.set("tab", next);
    setParams(nextParams, { replace: true });
  };

  return (
    <ScreenScaffold
      kind="pushed"
      title="标签"
      subtitle="打印、补打与打印记录"
      onBack={goBack}
      testId="labels-screen"
    >
      <LabelsCenter
        canWrite={canWrite}
        timeZone={session?.user?.timezone}
        initialTab={tab}
        onTabChange={changeTab}
      />
    </ScreenScaffold>
  );
}
