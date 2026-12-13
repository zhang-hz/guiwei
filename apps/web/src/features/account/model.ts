/**
 * 账号页展示模型（纯函数）：登录方式、Passkey、登录设备分组、恢复码状态与就绪风险。
 *
 * 职责：把 `AccountResponse` 契约数据翻译为账号页可渲染的文案与结构，集中所有回退链：
 * - 原始登录方式（password/pair/...）→ 用户语言；
 * - 原始 UA / 历史 `deviceLabel` → 友好设备名（永不直出 UA）；
 * - 恢复码兼容计数 → 「可用 / 格式 / 到期」唯一事实句；
 * - 就绪风险按「当前可用登录方式集合」计算，只保留一条最高优先级风险与一个可执行动作。
 *
 * 边界：不读网络/路由、不持有状态；不渲染组件；不修改数据。
 * 依赖方向：`@guiwei/shared` 契约与纯函数、`lib/datetime` 展示时间；不依赖页面组件。
 *
 * 关键不变量：
 * - 风险文案必须与同屏事实一致：有密码/同步 Passkey/可用恢复码时不得声称「可能无法登录」；
 * - 旧格式恢复码是可用总数的子集，二者的数字不并排呈现为可相加；
 * - 不可完成的风险动作不得作为 CTA（无密码且无恢复码时提示管理员恢复路径）。
 */
import type { AccountResponse, PasskeySummary } from "@guiwei/shared";
import { sessionDeviceKind, sessionDeviceName, type DeviceKind } from "@guiwei/shared/pure";

import { describeLoginMethod } from "../../copy/describe";
import { formatDate, formatDateTime, formatRelativeTime } from "../../lib/datetime";
import {
  passkeyBackupLabel,
  passkeyDisplayName,
  passkeyTransportLabel,
} from "../family/security-model";

/** 账号摘要的会话条目类型（与契约同源）。 */
export type AccountSession = AccountResponse["sessions"][number];

/** 恢复状态类型（与契约同源）。 */
export type RecoveryInfo = AccountResponse["recovery"];

/** 页内反馈（成功/失败），由触发区块就地渲染。 */
export interface AccountFeedback {
  tone: "error" | "notice";
  text: string;
}

/** 时间展示选项。 */
export interface AccountTimeOptions {
  /** 参照时间（毫秒）；测试注入固定值。 */
  now?: number;
  /** 家庭时区。 */
  timeZone?: string;
}

/**
 * 登录方式 → 用户语言；统一转发到共享术语字典 `copy/describe`。
 *
 * 账号页保留本导出名是为了让既有调用点与测试稳定；新增页面直接用 `describeLoginMethod`。
 */
export function authMethodLabel(method: string | null | undefined): string {
  return describeLoginMethod(method);
}

/** Passkey 行视图。 */
export interface PasskeyView {
  id: string;
  /** 展示标题（用户命名 > 认证器默认名 > 类型描述）；绝不是「未命名设备」。 */
  title: string;
  /** 类型描述（作为副信息，始终展示）。 */
  typeLabel: string;
  /** 同步语义：可跨设备使用 / 仅本设备。 */
  syncLabel: string;
  /** 最近使用相对时间。 */
  lastUsedLabel: string;
  /** 最近使用绝对时间（`title` 提示）。 */
  lastUsedAt: string | null;
  /** 尚未命名：页面应提供「命名」动作。 */
  needsName: boolean;
  /** 注册时间（详情副信息）。 */
  createdAtLabel: string;
}

/**
 * 把 Passkey 摘要翻译为行视图。
 *
 * 回退链与后端 `passkeyDisplayName` 一致：用户 label → 服务端 deviceName（旧数据可能为
 * 「未命名设备」，视为未命名）→ 认证器类型描述。
 *
 * @param passkey Passkey 摘要。
 * @param options 时间选项。
 * @returns 行视图；`needsName=true` 时调用方提供命名入口。
 */
export function passkeyView(
  passkey: PasskeySummary,
  options: AccountTimeOptions = {},
): PasskeyView {
  const typeLabel = passkeyTransportLabel(passkey.transports);
  const title = passkeyDisplayName(passkey);
  return {
    id: passkey.id,
    title,
    typeLabel,
    syncLabel: passkeyBackupLabel(passkey.backupEligible),
    lastUsedLabel: passkey.lastUsedAt
      ? formatRelativeTime(passkey.lastUsedAt, options)
      : "尚未使用",
    lastUsedAt: passkey.lastUsedAt,
    needsName: !passkey.label?.trim(),
    createdAtLabel: formatDate(passkey.createdAt, { now: options.now, timeZone: options.timeZone }),
  };
}

/** 会话行视图。 */
export interface SessionView {
  id: string;
  current: boolean;
  /** 友好设备名（永不直出原始 UA）。 */
  deviceName: string;
  deviceKind: DeviceKind;
  /** 登录方式中文。 */
  authMethodLabel: string;
  /** 最近活跃相对时间（「当前设备」行展示）。 */
  lastActiveLabel: string;
  /** 最近活跃绝对时间。 */
  lastActiveTitle: string;
  /** 最近活跃原始 ISO（分组排序用）。 */
  lastSeenAt: string;
  /** 会话创建时间（详情内）。 */
  createdAtLabel: string;
  /** 会话到期时间（详情内）。 */
  expiresAtLabel: string;
}

/** 设备分组：同一设备的多个会话聚合在一起，当前设备组排在最前。 */
export interface DeviceGroup {
  /** 分组键（设备类型 + 友好名）；仅用于 React key 与合并。 */
  key: string;
  deviceName: string;
  deviceKind: DeviceKind;
  /** 组内是否有当前会话。 */
  current: boolean;
  /** 组内会话：当前会话第一，其余按最近活跃倒序。 */
  sessions: SessionView[];
}

/**
 * 把会话列表按设备分组并排序（当前设备置顶）。
 *
 * 为什么先分组：同一台电脑可能留下多个会话（密码/扫码各一次），
 * 平铺时用户无法判断「这台设备是否就是我」，也无法一次看清设备数。
 *
 * @param sessions 账号摘要中的会话列表。
 * @param options 时间选项。
 * @returns 设备组；当前设备所在组排第一，其余按最近活跃倒序。
 */
export function groupSessions(
  sessions: readonly AccountSession[],
  options: AccountTimeOptions = {},
): DeviceGroup[] {
  const views = sessions.map((session): SessionView => {
    const deviceName = sessionDeviceName({
      deviceName: session.deviceName,
      deviceLabel: session.deviceLabel,
    });
    const deviceKind =
      session.deviceKind ??
      sessionDeviceKind({ deviceName, deviceLabel: session.deviceLabel });
    return {
      id: session.id,
      current: session.current,
      deviceName,
      deviceKind,
      authMethodLabel: authMethodLabel(session.authMethod),
      lastActiveLabel: formatRelativeTime(session.lastSeenAt, options),
      lastActiveTitle: formatDateTime(session.lastSeenAt, options.timeZone),
      lastSeenAt: session.lastSeenAt,
      createdAtLabel: formatDate(session.createdAt, { now: options.now, timeZone: options.timeZone }),
      expiresAtLabel: formatDate(session.expiresAt, {
        now: options.now,
        timeZone: options.timeZone,
      }),
    };
  });

  const groups = new Map<string, DeviceGroup>();
  for (const view of views) {
    const key = `${view.deviceKind}:${view.deviceName}`;
    const existing = groups.get(key);
    if (existing) {
      existing.sessions.push(view);
      existing.current = existing.current || view.current;
    } else {
      groups.set(key, {
        key,
        deviceName: view.deviceName,
        deviceKind: view.deviceKind,
        current: view.current,
        sessions: [view],
      });
    }
  }

  const latest = (group: DeviceGroup): number =>
    group.sessions.reduce((max, session) => Math.max(max, Date.parse(session.lastSeenAt) || 0), 0);
  return [...groups.values()]
    .map((group) => ({
      ...group,
      sessions: [...group.sessions].sort((left, right) => {
        if (left.current !== right.current) return left.current ? -1 : 1;
        return (Date.parse(right.lastSeenAt) || 0) - (Date.parse(left.lastSeenAt) || 0);
      }),
    }))
    .sort((left, right) => {
      if (left.current !== right.current) return left.current ? -1 : 1;
      return latest(right) - latest(left);
    });
}

/**
 * 当前设备之外的会话数（批量登出确认与按钮可用性的唯一来源）。
 *
 * @param sessions 账号摘要中的会话列表。
 * @returns 其他设备会话数。
 */
export function otherSessionCount(sessions: readonly AccountSession[]): number {
  return sessions.filter((session) => !session.current).length;
}

/** 恢复码格式分布。 */
export type RecoveryFormat = "none" | "legacy" | "modern" | "mixed";

/** 恢复码视图。 */
export interface RecoveryView {
  /** 可用组数（未使用且未过期）。 */
  available: number;
  /** 未使用总数（含已过期/旧格式；仅用于说明「另有 N 组不可用」）。 */
  unusedTotal: number;
  legacyAvailable: number;
  modernAvailable: number;
  format: RecoveryFormat;
  /** 可用码中最早的到期时间（ISO）；没有到期码为 null。 */
  expiresAt: string | null;
  legacyExpiresAt: string | null;
  /** 事实标题：「可用 10 组」/「没有可用恢复码」。 */
  title: string;
  /** 唯一事实句（计数语义 + 用途）。 */
  description: string;
  /** 旧格式/不可用风险说明；正常时为 null。 */
  warning: { tone: "warning" | "danger"; text: string } | null;
}

/** 可用恢复码计数；旧服务端缺字段时退回兼容计数（不区分过期，已知不足）。 */
export function recoveryAvailableCount(recovery: RecoveryInfo): number {
  return recovery.availableCount ?? recovery.codesRemaining;
}

/**
 * 把恢复状态翻译为唯一事实句。
 *
 * @param recovery 契约恢复状态。
 * @param options 时间选项。
 * @returns 恢复码视图。
 */
export function recoveryView(recovery: RecoveryInfo, options: AccountTimeOptions = {}): RecoveryView {
  const available = recoveryAvailableCount(recovery);
  const unusedTotal = recovery.codesRemaining;
  // 旧服务端没有格式拆分字段：用兼容计数推断（legacy 是未使用总数的子集）。
  const legacyAvailable = recovery.legacyAvailableCount ?? recovery.legacyCodesRemaining;
  const modernAvailable =
    recovery.modernAvailableCount ?? Math.max(0, available - legacyAvailable);
  const format: RecoveryFormat =
    recovery.format ??
    (available === 0
      ? "none"
      : legacyAvailable === 0
        ? "modern"
        : modernAvailable === 0
          ? "legacy"
          : "mixed");
  const expiresAt = recovery.expiresAt ?? null;
  const legacyExpiresAt = recovery.legacyExpiresAt ?? null;
  const unavailable = Math.max(0, unusedTotal - available);
  const unavailableText = unavailable > 0 ? `另有 ${unavailable} 组已失效。` : "";
  const legacyExpiry = legacyExpiresAt
    ? `${formatDate(legacyExpiresAt, { now: options.now, timeZone: options.timeZone })} 失效`
    : "即将失效";

  if (available === 0) {
    return {
      available,
      unusedTotal,
      legacyAvailable,
      modernAvailable,
      format: "none",
      expiresAt,
      legacyExpiresAt,
      title: "没有可用恢复码",
      description: `忘记密码且没有 Passkey 时，无法通过恢复码找回账号。${unavailableText}`,
      warning: {
        tone: "danger",
        text:
          unavailable > 0
            ? "现有恢复码已全部失效；生成新恢复码后才有兜底恢复方式。"
            : "生成一组恢复码后才有兜底恢复方式。",
      },
    };
  }

  if (format === "legacy") {
    return {
      available,
      unusedTotal,
      legacyAvailable,
      modernAvailable,
      format,
      expiresAt,
      legacyExpiresAt,
      title: `可用 ${available} 组`,
      description: `当前恢复码都是旧格式，${legacyExpiry}；过期后不能再用于恢复账号。${unavailableText}`,
      warning: {
        tone: "warning",
        text: `旧格式恢复码 ${legacyExpiry}；生成新恢复码后旧码立即失效。`,
      },
    };
  }

  if (format === "mixed") {
    return {
      available,
      unusedTotal,
      legacyAvailable,
      modernAvailable,
      format,
      expiresAt,
      legacyExpiresAt,
      title: `可用 ${available} 组`,
      description: `其中 ${legacyAvailable} 组为旧格式，${legacyExpiry}；旧格式是可用码的子集，不是额外的新码。${unavailableText}`,
      warning: {
        tone: "warning",
        text: `其中 ${legacyAvailable} 组旧格式恢复码${legacyExpiresAt ? `将于 ${formatDate(legacyExpiresAt, { now: options.now, timeZone: options.timeZone })} 失效` : "即将失效"}。`,
      },
    };
  }

  return {
    available,
    unusedTotal,
    legacyAvailable,
    modernAvailable,
    format: "modern",
    expiresAt,
    legacyExpiresAt,
    title: `可用 ${available} 组`,
    description: `忘记密码且没有 Passkey 时，可用用户名 + 恢复码找回账号。${unavailableText}`,
    warning: null,
  };
}

/** 就绪风险动作：必须是当前会话可完成的验证路径。 */
export type AccountRiskAction = "password" | "recovery" | "add-passkey";

/** 就绪/风险横幅（全页最多一条）。 */
export interface AccountRisk {
  id: "no-recovery-path" | "legacy-recovery" | "no-recovery-codes" | "device-bound-only";
  tone: "danger" | "warning";
  title: string;
  /** 触发事实 + 为什么 + 不做的后果（不制造无依据焦虑）。 */
  description: string;
  /** 可执行动作；不可完成时为 null（如无密码且无恢复码）。 */
  action: AccountRiskAction | null;
  actionLabel: string | null;
}

/** 风险计算输入。 */
export interface AccountSecuritySnapshot {
  /** 是否已设置密码。 */
  passwordSet: boolean;
  /** Passkey 凭据列表。 */
  passkeys: readonly PasskeySummary[];
  /** 恢复状态。 */
  recovery: RecoveryInfo;
}

/**
 * 计算账号就绪风险（全页最多一条，按严重度取最高）。
 *
 * 判定基于「当前可用登录方式集合」，而不是 Passkey 数量：
 * 密码 / 可跨设备 Passkey（`backupEligible`）/ 可用恢复码都是跨设备兜底；
 * 只要存在足够的跨设备方式，就不得提示「换手机可能无法登录」。
 *
 * 风险优先级：
 * 1. 无密码 + 无可用恢复码 + 无同步 Passkey（换设备/丢设备后无法登录）；
 * 2. 存在旧格式可用恢复码（即将失效，忘记密码时失去恢复通道）；
 * 3. 有密码但没有可用恢复码（忘记密码时无兜底）；
 * 4. 无密码 + Passkey 全部仅限本机（换设备只能靠恢复码）。
 *
 * @param snapshot 账号安全快照。
 * @param options 时间选项（旧码到期日按家庭时区展示）。
 * @returns 风险；账号具备足够跨设备登录方式时返回 null（不显示横幅）。
 */
export function accountRisk(
  snapshot: AccountSecuritySnapshot,
  options: AccountTimeOptions = {},
): AccountRisk | null {
  const { passwordSet, passkeys } = snapshot;
  const recovery = recoveryView(snapshot.recovery, options);
  const hasPasskey = passkeys.length > 0;
  const hasSyncPasskey = passkeys.some((passkey) => passkey.backupEligible);
  const availableRecovery = recovery.available;
  const canSetPassword = hasPasskey;
  const canRotate = passwordSet || availableRecovery > 0;

  if (!passwordSet && availableRecovery === 0 && !hasSyncPasskey) {
    if (!hasPasskey) {
      return {
        id: "no-recovery-path",
        tone: "danger",
        title: "账号没有可用的登录方式",
        description:
          "当前没有密码、Passkey 和可用恢复码。请让家庭管理员在服务器上用运维恢复命令重置登录方式。",
        action: null,
        actionLabel: null,
      };
    }
    return {
      id: "no-recovery-path",
      tone: "danger",
      title: "只有这台设备能登录",
      description:
        "当前只有仅限本机的 Passkey，且没有密码和可用恢复码；丢失这台设备后将无法登录。",
      action: canSetPassword ? "password" : null,
      actionLabel: canSetPassword ? "设置密码" : null,
    };
  }

  if (recovery.legacyAvailable > 0) {
    return {
      id: "legacy-recovery",
      tone: "warning",
      title: recovery.legacyExpiresAt
        ? `恢复码将于 ${formatDate(recovery.legacyExpiresAt, { now: options.now, timeZone: options.timeZone })} 失效`
        : "旧格式恢复码即将失效",
      description: `可用 ${recovery.available} 组中有 ${recovery.legacyAvailable} 组是旧格式；失效后忘记密码时将无法用它们恢复账号。`,
      action: canRotate ? "recovery" : null,
      actionLabel: canRotate ? "生成新恢复码" : null,
    };
  }

  if (passwordSet && availableRecovery === 0) {
    return {
      id: "no-recovery-codes",
      tone: "warning",
      title: "没有可用的恢复码",
      description: "忘记密码时只能用 Passkey 登录或请管理员恢复；现在生成恢复码可作为兜底。",
      action: canRotate ? "recovery" : null,
      actionLabel: canRotate ? "生成新恢复码" : null,
    };
  }

  if (!passwordSet && !hasSyncPasskey) {
    return {
      id: "device-bound-only",
      tone: "warning",
      title: "换设备只能靠恢复码",
      description:
        "当前没有密码，Passkey 仅限本设备；换手机或这台设备丢失时，需要用一组恢复码登录。",
      action: canSetPassword ? "password" : null,
      actionLabel: canSetPassword ? "设置密码" : null,
    };
  }

  return null;
}

/**
 * 账号状态文案（活跃/停用/已删除）；停用与删除状态需要页面级说明。
 *
 * @param status 契约账号状态。
 * @returns 可读状态；active 返回 null（正常状态不展示横幅）。
 */
export function accountStatusNotice(
  status: AccountResponse["user"]["status"],
): { tone: "danger" | "warning"; text: string } | null {
  if (status === "active") return null;
  if (status === "suspended") {
    return {
      tone: "warning",
      text: "账号已被管理员停用，敏感操作可能无法使用；需要恢复请联系家庭管理员。",
    };
  }
  return {
    tone: "danger",
    text: "账号已标记删除，登录与敏感操作将不可用；需要恢复请联系家庭管理员。",
  };
}

/**
 * 会话「离线」判断：仅用于在断网时禁用写操作并解释原因。
 *
 * @param online `navigator.onLine` 的当前值。
 * @returns 离线时为 true。
 */
export function isOffline(online: boolean): boolean {
  return !online;
}
