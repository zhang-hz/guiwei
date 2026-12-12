/**
 * 管理台「运维中心」契约派生类型（单一来源）。
 *
 * 职责：从 `AdminOpsStatus` / `AdminOpsAction` 推导各区块/条目类型，供展示模型与组件
 * 引用，避免手写第二套字段。
 *
 * 边界：只做类型推导，不含任何运行期逻辑、默认值或文案；契约变更时这里先收敛。
 * 依赖方向：仅依赖 `@guiwei/shared`；不得反向依赖视图或 feature 模块。
 */
import type { AdminOpsAction, AdminOpsStatus } from "@guiwei/shared";

/** 备份与恢复区块。 */
export type OpsBackupSection = NonNullable<AdminOpsStatus["backup"]>;
/** 站点与发布区块。 */
export type OpsReleasesSection = NonNullable<AdminOpsStatus["releases"]>;
/** 证书区块。 */
export type OpsCertificateSection = NonNullable<AdminOpsStatus["certificate"]>;
/** 主机与系统区块。 */
export type OpsSystemSection = NonNullable<AdminOpsStatus["system"]>;
/** 一键操作队列区块。 */
export type OpsActionsSection = NonNullable<AdminOpsStatus["actions"]>;
/** 最近一次备份。 */
export type OpsLastBackup = NonNullable<OpsBackupSection["lastBackup"]>;
/** 最近一次校验。 */
export type OpsLastVerify = NonNullable<OpsBackupSection["lastVerify"]>;
/** 最近一次隔离恢复演练。 */
export type OpsLastDrill = NonNullable<OpsBackupSection["lastDrill"]>;
/** 定时器条目。 */
export type OpsTimer = OpsSystemSection["timers"][number];
/** 状态文件里的最近部署（当前契约由 system.ci 承载）。 */
export type OpsCiInfo = NonNullable<OpsSystemSection["ci"]>;
/** 静态版本条目。 */
export type OpsReleaseItem = OpsReleasesSection["items"][number];
/** 最近一条一键操作记录。 */
export type OpsRecentAction = OpsActionsSection["recent"][number];
/** 一键操作动作（与服务端 allowlist 一致）。 */
export type OpsActionKind = AdminOpsAction["action"];
/** 一键操作状态。 */
export type OpsActionStatus = AdminOpsAction["status"];
/** 备份/校验/演练的结果状态。 */
export type OpsResultStatus = OpsLastBackup["status"];
/** 证书状态。 */
export type OpsCertificateStatus = OpsCertificateSection["status"];
/** 部署结果。 */
export type OpsDeployResult = OpsCiInfo["lastResult"];
/** 最近一次部署（host deploy 投影；旧服务端缺省）。 */
export type OpsDeployInfo = NonNullable<OpsSystemSection["deploy"]>;
/** 部署历史条目。 */
export type OpsDeployHistoryEntry = NonNullable<OpsSystemSection["deployHistory"]>[number];
/** 服务/容器健康条目。 */
export type OpsServiceHealth = NonNullable<OpsSystemSection["services"]>[number];
/** 维护态。 */
export type OpsMaintenance = NonNullable<OpsSystemSection["maintenance"]>;
/** 诊断（doctor）摘要。 */
export type OpsDoctor = NonNullable<OpsSystemSection["doctor"]>;
/** CDN 生效状态。 */
export type OpsCdnStatus = NonNullable<OpsSystemSection["cdn"]>;
/** 备份历史条目（最新在前）。 */
export type OpsBackupHistoryEntry = NonNullable<OpsBackupSection["history"]>[number];
/** 最近一次恢复/演练记录（host 投影）。 */
export type OpsLastRestore = NonNullable<OpsBackupSection["lastRestore"]>;
/** 最近一次校验失败（host 投影）。 */
export type OpsLastVerifyFailure = NonNullable<OpsBackupSection["lastVerifyFailure"]>;
/** 最近一次备份失败（host 投影）。 */
export type OpsLastFailure = NonNullable<OpsBackupSection["lastFailure"]>;
/** 排队/运行中的一键操作明细。 */
export type OpsRunningAction = NonNullable<OpsActionsSection["running"]>[number];
