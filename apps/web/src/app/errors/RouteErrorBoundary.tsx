/**
 * 路由级错误边界。
 *
 * 职责：页面渲染异常时给出可读错误与恢复动作，而不是白屏；已保存数据不因边界重置丢失。
 * 边界按路由分别包裹：一个页面的渲染异常不影响壳层导航与其他页面。
 *
 * 约束：
 * - 只捕获渲染期异常；网络失败、业务错误仍由页面态（error/conflict）处理；
 * - 错误详情只用于排查（控制台 + 问题编号），界面不展示堆栈与内部标识；
 * - 重置按钮重建子树，允许用户重试瞬时渲染问题；返回首页始终可达。
 */
import { Component, type ErrorInfo, type ReactNode } from "react";

import { usePlatformNavigate } from "../../platform/usePlatformNavigate";
import { PageState } from "../states/PageState";

interface RouteErrorBoundaryProps {
  /** 当前路由的可读名称，用于错误文案定位。 */
  routeTitle: string;
  children: ReactNode;
}

interface RouteErrorBoundaryState {
  error: unknown;
  hasError: boolean;
}

export class RouteErrorBoundary extends Component<
  RouteErrorBoundaryProps,
  RouteErrorBoundaryState
> {
  state: RouteErrorBoundaryState = { error: null, hasError: false };

  static getDerivedStateFromError(error: unknown): RouteErrorBoundaryState {
    return { error, hasError: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    // 保留控制台证据供排查；界面只呈现可读原因，不把堆栈暴露给用户。
    console.error(`[route] ${this.props.routeTitle} 页面加载失败`, error, info.componentStack);
  }

  private reset = (): void => {
    this.setState({ error: null, hasError: false });
  };

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    return (
      <RouteErrorFallback
        routeTitle={this.props.routeTitle}
        error={this.state.error}
        onReset={this.reset}
      />
    );
  }
}

function RouteErrorFallback({
  routeTitle,
  error,
  onReset,
}: {
  routeTitle: string;
  error: unknown;
  onReset: () => void;
}) {
  const platformNavigate = usePlatformNavigate();
  return (
    <div className="route-error-layer">
      <PageState
        state="error"
        title={`「${routeTitle}」没有加载出来`}
        description="页面遇到意外错误，可以重试或回到首页。"
        error={error}
        actionLabel="重试"
        onAction={onReset}
        secondaryActionLabel="返回首页"
        onSecondaryAction={() => platformNavigate("/")}
      />
    </div>
  );
}
