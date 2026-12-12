/**
 * 会话事件总线。
 *
 * 职责：把「认证态失效」这个跨层事实从 HTTP 层/命令层广播给会话 Provider，避免
 * 数据层反向依赖 React 上下文。
 *
 * 约束：
 * - 事件只是通知，不携带业务数据；会话 Provider 收到后清空会话并触发会话门跳转；
 * - 订阅/发布都是同步调用，单线程事件循环内完成，不引入异步竞态；
 * - 事件监听器异常被隔离，避免一个监听器影响其他订阅者。
 */
export type SessionEventType = "unauthorized" | "signed-out";

export interface SessionEvent {
  type: SessionEventType;
  /** 触发来源，用于排查（http/query/logout）。 */
  source: string;
}

type SessionEventListener = (event: SessionEvent) => void;

const listeners = new Set<SessionEventListener>();

/** 发布会话事件；监听器异常不影响发布流程。 */
export function publishSessionEvent(event: SessionEvent): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // 会话事件是尽力通知：监听器异常不应打断请求/登出流程。
    }
  }
}

/** 订阅会话事件，返回取消订阅函数。 */
export function subscribeSessionEvent(listener: SessionEventListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
