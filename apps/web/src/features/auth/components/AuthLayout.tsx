/**
 * 认证页布局（欢迎 / 登录 / 恢复 / 创建家庭 / 邀请加入共用）。
 *
 * 视觉沿用已认可的原型欢迎页：品牌标记 + slogan + 漂浮微缩柜体 + 底部操作区；
 * 表单模式（compact）收起装饰，把空间让给输入与错误提示。
 *
 * 布局：认证页是 ScreenScaffold 的 auth 变体，内容列限宽（PC 不再让按钮横跨整屏），
 * 滚动交给脚手架的唯一滚动视口，键盘弹起时内容仍可滚动到达。这里不做任何认证判断。
 *
 * 视觉归属：品牌/舞台/脚注的视觉在 `components/surfaces/auth/AuthSurfaces.module.css`
 * （认证/引导视觉例外域，组件层）；本文件只组合结构与稳定的布局类。
 */
import type { ReactNode } from "react";
import { Logo } from "../../../lib/icons";
import { IsoCabinet } from "../../../components/IsoCabinet";
import { ScreenScaffold } from "../../../components/layout";
import type { AuthFailure } from "../bootstrap";
import { AuthErrorNotice } from "./AuthForms";
import surfaces from "../../../components/surfaces/auth/AuthSurfaces.module.css";
import "../auth.css";

export interface AuthLayoutProps {
  /** 主标题；欢迎页使用品牌 slogan。 */
  title?: string;
  /** 副标题。 */
  subtitle?: string;
  /** 表单模式：隐藏漂浮装饰。 */
  compact?: boolean;
  /** 顶部内联提示（非错误）。 */
  notice?: ReactNode;
  /** 顶部内联错误（表单级，不弹全局 toast）；带错误码/请求 ID 时提供复制。 */
  error?: AuthFailure | string | null;
  /** 底部脚注（纯文本或可展开的隐私说明节点）。 */
  legal?: ReactNode;
  /** 页面根 testid；登录与邀请页共用布局但保持各自稳定锚点。 */
  testId?: string;
  children: ReactNode;
}

export function AuthLayout({
  title = "每件东西，都有位置。",
  subtitle = "用 Face ID 登录，不需要密码。",
  compact = false,
  notice,
  error,
  legal,
  testId = "onboarding-screen",
  children,
}: AuthLayoutProps) {
  return (
    <ScreenScaffold
      kind="auth"
      measure="read"
      className={`auth ${compact ? "auth--form" : ""}`.trim()}
      testId={testId}
    >
      <div className={`onboarding ${compact ? surfaces.compact : ""}`.trim()}>
        <div className="onboarding__top">
          <div className="onboarding__brand">
            <Logo size={compact ? 48 : 64} />
            <div className={surfaces.name}>归位</div>
            <div className={surfaces.en}>GUIWEI</div>
          </div>
          <h1 className={surfaces.slogan}>{title}</h1>
          <p className={surfaces.sub}>{subtitle}</p>
        </div>

        {!compact && (
          <div className="onboarding__stage" aria-hidden="true">
            <div className={surfaces.halo} />
            <div className="onboarding__items">
              <div className={`onboarding__item onboarding__item--0 ${surfaces.item}`}>
                <IsoCabinet variant="wardrobe" tint="#C9805C" />
              </div>
              <div className={`onboarding__item onboarding__item--1 ${surfaces.item}`}>
                <IsoCabinet variant="drawer" tint="#C08A6D" />
              </div>
              <div className={`onboarding__item onboarding__item--2 ${surfaces.item}`}>
                <IsoCabinet variant="bookshelf" tint="#A98C6E" />
              </div>
              <div className={`onboarding__item onboarding__item--3 ${surfaces.item}`}>
                <IsoCabinet variant="shoe" tint="#D2A24C" />
              </div>
            </div>
            <div className={surfaces.shadow} />
          </div>
        )}

        <div className="onboarding__bottom auth__bottom">
          {notice && <div className={surfaces.notice}>{notice}</div>}
          <AuthErrorNotice failure={error} />
          {children}
          {legal && <div className={surfaces.legal}>{legal}</div>}
        </div>
      </div>
    </ScreenScaffold>
  );
}
