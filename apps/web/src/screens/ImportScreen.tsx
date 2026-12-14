/**
 * 生成入口深链 `/import`：重定向到模型库的统一生成入口。
 *
 * 职责：以当前查询参数为底写入 `tab=workbench&compose=1`，保留 `item`/`from` 等上下文，
 * 交给模型库 Sheet 完成「模型 + 生成目标 + Run」一次提交；页面自身不渲染表单。
 *
 * 边界：不发起任何写命令、不做权限判定（路由权限保留 editor）、不重复实现上传或运行界面。
 *
 * 依赖方向：仅 `react-router-dom`；不依赖 feature、数据层或管理台。
 *
 * 关键不变量：
 * - 重定向用 `replace`，不在浏览器历史里留下一个空的中转页；
 * - `tab`/`compose` 以目标值为准，其它查询参数原样保留。
 */
import { Navigate, useSearchParams } from "react-router-dom";

/** 生成入口深链重定向。 */
export function ImportScreen() {
  const [params] = useSearchParams();
  const rest = new URLSearchParams(params);
  rest.delete("tab");
  rest.delete("compose");
  const next = new URLSearchParams();
  next.set("tab", "workbench");
  next.set("compose", "1");
  for (const [key, value] of rest) next.append(key, value);
  return <Navigate replace to={`/models?${next.toString()}`} />;
}
