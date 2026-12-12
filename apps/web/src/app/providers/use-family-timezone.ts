/**
 * 家庭时区 hook（展示用）。
 *
 * 职责：从已认证会话读取家庭/个人时区，供页面把服务端 UTC ISO 时间交给
 * `lib/datetime` 渲染；未登录或会话未就绪时回退浏览器时区。
 *
 * 边界：只做展示时区选择，不写服务端设置；时区权威仍是 `GET /auth/session` 与家庭设置。
 *
 * 依赖方向：app/providers → features/session 的纯函数 + React context；
 * 组件/页面消费本 hook，不直接读会话形状。
 */
import { useSession } from "./SessionProvider";
import { familyTimezone } from "../../features/session/model";

/**
 * 当前展示时区（IANA 名）。
 *
 * @returns 家庭时区；会话缺失时回退浏览器时区。
 */
export function useFamilyTimezone(): string {
  const { session } = useSession();
  return familyTimezone(session);
}
