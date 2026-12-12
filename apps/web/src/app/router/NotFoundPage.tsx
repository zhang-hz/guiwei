/**
 * 未知路径的页面级 404。
 *
 * 交互口径（`docs/design/04-interaction-spec.md` §1）：未知路径明确告知不存在，
 * 同时提供两条真实可用的退路——回首页与返回上一页；不静默重定向到首页，
 * 避免用户看不出链接已经失效。两条动作都走平台感知导航，防止从 PC/平板壳层落回手机外框。
 */
import { usePlatformBack, usePlatformNavigate } from "../../platform/usePlatformNavigate";
import { PageState } from "../states/PageState";

export function NotFoundPage() {
  const platformNavigate = usePlatformNavigate();
  const goBack = usePlatformBack();

  return (
    <div className="screen screen--no-tab">
      <PageState
        state="error"
        title="页面不存在"
        description="链接可能已经失效，回到首页继续，或返回上一页。"
        actionLabel="回首页"
        onAction={() => platformNavigate("/")}
        secondaryActionLabel="返回上一页"
        onSecondaryAction={goBack}
      />
    </div>
  );
}
