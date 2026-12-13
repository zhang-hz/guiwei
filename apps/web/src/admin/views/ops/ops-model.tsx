/**
 * 管理台「运维中心」展示模型入口（职责拆分后的统一出口）。
 *
 * 职责：按职责把展示模型拆成 `ops-contract`（契约派生类型）、`ops-action`（操作与
 * 状态文案）、`ops-format`（时间/数值/快照）、`ops-status-model`（区块口径）、
 * `ops-activity-model`（活动/结果条/CLI/详情枚举）五个模块，并从本文件统一导出；
 * 视图与组件只从这里取模型，不直接跨模块依赖。
 *
 * 边界：本文件不承载实现，只做再导出；任何模块不得反向 import 本文件（避免循环）。
 * 依赖方向：components/views → 本入口 → 五个模型模块。
 */
export * from "./ops-contract";
export * from "./ops-action";
export * from "./ops-format";
export * from "./ops-status-model";
export * from "./ops-activity-model";
