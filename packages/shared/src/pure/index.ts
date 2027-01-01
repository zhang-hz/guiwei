/**
 * 纯函数分层入口（无 Zod 依赖，可安全进入浏览器首屏）。
 *
 * 职责：`@guiwei/shared/pure` 子路径的公共导出面，聚合格位、结构差集、叠放布局、容量、
 * 位置与待归位、条码、库存派生等确定性纯函数；浏览器数据层与 Core 只从这里导入纯函数，
 * 避免把 `zod-config` 与全部 schema 带进首屏 bundle。
 *
 * 权威文档：`docs/architecture/implementation/index.md` §4（共享纯函数）、
 * `docs/architecture/backend/placement-and-capacity.md`、`inventory-and-catalog.md`。
 *
 * 约束：本目录只允许纯函数（不读时钟/随机/IO/网络）；schema 与 DTO 类型请从包入口或
 * `@guiwei/shared/schemas/*` 导入（那些模块会引入 zod）。
 *
 * @packageDocumentation
 */
export * from './cell.js';
export * from './structure.js';
export * from './layout.js';
export * from './capacity.js';
export * from './location.js';
export * from './barcode.js';
export * from './inventory.js';
export * from './label-code.js';
export * from './label-payload.js';
export * from './label-media.js';
export * from './user-agent.js';
export * from './named-color.js';
export * from './container-color.js';
