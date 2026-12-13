/**
 * 手机扫码批准页 `/pair`（设备壳内静态页面）。
 *
 * 职责：作为路由元素薄包装，渲染认证域的扫码批准界面；页面自身处理未登录/已登录/过期态。
 * 边界：不直接 fetch、不解析后端字段；二维码 fragment 的读取与清理在 `features/auth/pair`。
 */
import { PairScreen as PairScreenView } from "../features/auth/pair";

export function PairScreen() {
  return <PairScreenView />;
}
