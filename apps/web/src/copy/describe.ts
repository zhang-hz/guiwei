/**
 * 用户可见术语/原始值字典（客户端唯一映射入口）。
 *
 * 职责：把服务端枚举、内部标识、版本号、User-Agent、接口端点等「实现值」翻译为
 * 普通页面可展示的用户语言。页面与共享组件只调用 `describe*`，不直接拼接后端字段。
 *
 * 边界：
 * - 不做业务判定（例如「能否发布」由状态机/契约决定），只做展示映射；
 * - 不读取网络/React/路由，纯函数、可单测；
 * - 专业面板（运维/诊断）仍可展示原始标识，但首现必须配中文解释；普通页面禁止直出；
 * - 未知值必须返回稳定的人话兜底（「其他状态」「无法识别的设备」），不得回显原始枚举，
 *   避免新增后端枚举时界面上突然出现英文标识。
 *
 * 依赖方向：`copy/` 只依赖 `@guiwei/shared/pure` 的显示摘要纯函数，不依赖页面/数据层；
 * 页面、feature 展示模型与共享组件可导入本模块，本模块不得反向导入它们。
 *
 * 关键不变量：
 * - 任何 `describe*` 都不返回原始 UA、原始状态枚举或内部字段名；
 * - 同一语义在全站只有一个词（模型状态/登录方式/任务类型/版本）；
 * - 「未知」不是失败文案：必须说明「无法识别/较早创建」等可理解原因。
 */
import {
  looksLikeRawUserAgent,
  summarizeUserAgent,
  UNRECOGNIZED_DEVICE_NAME,
  type DeviceKind,
} from "@guiwei/shared/pure";

/** 登录方式展示文案（密码/扫码/Passkey/恢复码等）。 */
export function describeLoginMethod(method: string | null | undefined): string {
  switch (method) {
    case "password":
      return "密码登录";
    case "passkey":
      return "Passkey 登录";
    case "recovery":
      return "恢复码登录";
    case "pair":
      return "扫码登录（手机批准）";
    case "register":
      return "注册时登录";
    case "invite":
      return "接受邀请登录";
    case "ops_recovery":
      return "管理员恢复登录";
    default:
      return "较早创建的会话（无法识别登录方式）";
  }
}

/** 设备类型展示文案；用于分组标题与设备图标说明。 */
export function describeDeviceKind(kind: DeviceKind | null | undefined): string {
  switch (kind) {
    case "phone":
      return "手机";
    case "tablet":
      return "平板";
    case "desktop":
      return "电脑";
    default:
      return "其他设备";
  }
}

/**
 * 设备展示名：优先使用服务端已回退的友好名；原始 UA 只折叠为摘要，永不直出。
 *
 * @param deviceName 服务端回退链后的设备名（可为空）。
 * @param userAgent 原始 UA（仅用于摘要兜底，不会出现在返回值中）。
 * @returns 用户可读设备名；无法识别时返回「无法识别的设备（较早登录）」。
 */
export function describeDeviceName(
  deviceName: string | null | undefined,
  userAgent?: string | null,
): string {
  const name = deviceName?.trim();
  if (name && !looksLikeRawUserAgent(name)) return name;
  if (looksLikeRawUserAgent(userAgent) || userAgent) {
    const summary = summarizeUserAgent(userAgent);
    if (summary !== "未知设备") return summary;
  }
  return UNRECOGNIZED_DEVICE_NAME;
}

/** 模型生成运行状态（RunStatus）。 */
export function describeModelRunStatus(status: string | null | undefined): string {
  switch (status) {
    case "queued":
      return "排队中";
    case "running":
      return "生成中";
    case "waiting_human":
      return "等待确认";
    case "done":
      return "已完成";
    case "failed":
      return "未完成";
    case "canceled":
      return "已取消";
    default:
      return "状态未知";
  }
}

/** 模型工作区状态（Run 投影的 workspaceStatus）。 */
export function describeModelWorkspaceStatus(status: string | null | undefined): string {
  switch (status) {
    case "generating":
      return "正在生成";
    case "checking":
      return "正在检查";
    case "ready_for_confirmation":
      return "等待确认";
    case "needs_revision":
      return "需要修改";
    case "check_incomplete":
      return "检查未完成";
    case "failed":
      return "生成失败";
    default:
      return "状态未知";
  }
}

/** 目录条目发布状态（CatalogEntryStatus）。 */
export function describeCatalogStatus(status: string | null | undefined): string {
  switch (status) {
    case "draft":
      return "草稿";
    case "validated":
      return "待确认";
    case "in_review":
      return "审核中";
    case "approved":
      return "已确认";
    case "published":
      return "已发布";
    case "deprecated":
      return "已停用";
    case "archived":
      return "已归档";
    case "rejected":
      return "未通过";
    default:
      return "状态未知";
  }
}

/** 异步任务状态（JobStatus）。 */
export function describeJobStatus(status: string | null | undefined): string {
  switch (status) {
    case "queued":
      return "排队中";
    case "running":
      return "进行中";
    case "done":
      return "已完成";
    case "dead":
      return "失败";
    case "canceled":
      return "已取消";
    default:
      return "状态未知";
  }
}

/** 任务类型 → 用户语言；禁止把 `model.generate` 一类点号标识直接给用户。 */
export function describeJobType(type: string | null | undefined): string {
  switch (type) {
    case "model.generate":
    case "clay.generate":
      return "生成模型";
    case "model.render":
    case "clay.render":
      return "渲染模型";
    case "model.review":
    case "clay.review":
      return "模型审核";
    case "model.publish":
    case "clay.publish":
      return "发布模型";
    case "model.continue":
    case "clay.continue":
      return "继续生成";
    case "model.batch":
    case "clay.batch":
      return "批量生成";
    case "clay.recompile":
      return "重新编译模型";
    case "media.thumbnail":
      return "生成缩略图";
    case "media.gc":
      return "清理媒体文件";
    case "search.index.item":
      return "更新物品索引";
    case "search.reindex.family":
      return "重建家庭索引";
    case "ai.storage_advice":
      return "生成收纳建议";
    case "ai.memory.aggregate":
      return "汇总家庭记忆";
    case "export.family":
      return "导出家庭数据";
    case "import.csv":
      return "导入物品数据";
    case "notify.reminder.scan":
      return "扫描提醒";
    case "ops.cleanup":
      return "清理运维临时文件";
    default:
      return "其他任务";
  }
}

/** 模型审查结论（ModelReviewDecision）。 */
export function describeReviewDecision(decision: string | null | undefined): string {
  switch (decision) {
    case "approved":
      return "通过";
    case "rejected":
      return "未通过";
    case "changes_requested":
      return "需要修改";
    default:
      return "结论未知";
  }
}

/**
 * 版本号展示：`r3` / `revision=3` → `第 3 版`。
 *
 * @param revision 版本序号（从 1 开始）；无效/缺失返回「版本未知」。
 * @returns 用户可读版本文案。
 */
export function describeRevision(revision: number | null | undefined): string {
  if (typeof revision !== "number" || !Number.isFinite(revision) || revision < 1) {
    return "版本未知";
  }
  return `第 ${Math.trunc(revision)} 版`;
}

/**
 * 站点/构建版本展示：语义化版本保留编号，本地构建显示短提交，其他形态给稳定兜底。
 *
 * @param version 服务端/构建注入的版本标识（可能为空）。
 * @returns 用户可读版本；不直出内部长标识。
 */
export function describeSiteVersion(version: string | null | undefined): string {
  const value = version?.trim();
  if (!value) return "版本未知";
  if (/^v?\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/u.test(value)) {
    return value.startsWith("v") ? value : `v${value}`;
  }
  const local = /^local-([0-9a-f]{7,})/iu.exec(value);
  if (local) return `本地构建 · ${local[1].slice(0, 7)}`;
  const release = /^release-(.+)$/u.exec(value);
  if (release) return `发布 ${release[1]}`;
  if (/^r\d+$/u.test(value)) return describeRevision(Number(value.slice(1)));
  return "自定义版本";
}

/** HTTP 方法 → 失败/诊断场景的用户可读动作（无法识别具体端点时的兜底）。 */
function methodAction(method: string): string {
  switch (method.toUpperCase()) {
    case "GET":
      return "读取数据";
    case "POST":
      return "提交操作";
    case "PUT":
    case "PATCH":
      return "保存修改";
    case "DELETE":
      return "删除数据";
    default:
      return "发送请求";
  }
}

/** 已知端点的人类可读摘要；新增端点时在这里登记，保持一个动作一个词。 */
const ENDPOINT_LABELS: ReadonlyArray<{ method: string; pattern: RegExp; label: string }> = [
  { method: "GET", pattern: /^\/auth\/session$/u, label: "读取登录状态" },
  { method: "GET", pattern: /^\/auth\/account$/u, label: "读取账号信息" },
  { method: "GET", pattern: /^\/auth\/sessions$/u, label: "读取登录设备" },
  { method: "POST", pattern: /^\/auth\/sessions\/[^/]+\/revoke$/u, label: "登出设备" },
  { method: "POST", pattern: /^\/auth\/logout$/u, label: "退出登录" },
  { method: "GET", pattern: /^\/home\/summary$/u, label: "读取首页概览" },
  { method: "GET", pattern: /^\/notifications/u, label: "读取提醒" },
  { method: "GET", pattern: /^\/admin\/users/u, label: "读取用户列表" },
  { method: "GET", pattern: /^\/admin\/ops/u, label: "读取运维状态" },
  { method: "GET", pattern: /^\/clay\/model-runs/u, label: "读取生成任务" },
  { method: "POST", pattern: /^\/clay\/model-runs/u, label: "生成模型" },
  { method: "GET", pattern: /^\/catalog/u, label: "读取模型目录" },
  { method: "GET", pattern: /^\/items/u, label: "读取物品" },
  { method: "POST", pattern: /^\/items/u, label: "保存物品" },
  { method: "GET", pattern: /^\/export/u, label: "导出家庭数据" },
  { method: "POST", pattern: /^\/import/u, label: "导入物品数据" },
];

/**
 * 接口端点 → 用户可读动作摘要（用于错误请求编号旁的诊断说明，不直出路径）。
 *
 * @param method HTTP 方法。
 * @param path 请求路径（`/api/v1` 前缀会被忽略）。
 * @returns 人话动作；未知端点按方法给通用动作，绝不回显路径。
 */
export function describeEndpoint(method: string | null | undefined, path: string | null | undefined): string {
  const verb = (method ?? "GET").toUpperCase();
  const normalized = (path ?? "").replace(/^\/api\/v\d+/u, "");
  for (const entry of ENDPOINT_LABELS) {
    if (entry.method === verb && entry.pattern.test(normalized)) return entry.label;
  }
  return methodAction(verb);
}

/** 原始 User-Agent → 稳定摘要；调用方不得自行截断/展示原始 UA。 */
export function describeUserAgent(userAgent: string | null | undefined): string {
  return summarizeUserAgent(userAgent);
}
