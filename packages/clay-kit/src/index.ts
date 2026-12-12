/**
 * `@guiwei/clay-kit` 包入口。
 *
 * 职责：导出 Clay Scene IR 类型/版本/预算、15 个组件工厂、`shade`/`palette`、IR 规范化与哈希统计工具；
 * JSX 运行时通过子路径 `@guiwei/clay-kit/jsx-runtime` 使用（见 package.json exports）。
 *
 * 权威文档：`docs/progress/ai-clay-codegen/implementation/02-data-and-api.md`；
 * `docs/progress/ai-clay-codegen/full-design/04-data-contracts.md`（IR/哈希）、
 * `full-design/05-compiler-sandbox-gates.md`（编译器契约）。
 *
 * 约束：本包不依赖 three/React/DOM/Node IO；只产出纯 JSON IR，不产生三角形/网格。
 */
export * from './types.js';
export * from './palette.js';
export * from './ir.js';
export * from './normalize.js';
export * from './components.js';
export * from './polygon.js';
export * from './polygon.js';
