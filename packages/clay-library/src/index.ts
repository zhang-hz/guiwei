/**
 * `@guiwei/clay-library` 包入口。
 *
 * 职责：导出 Clay Library 内容（21 canonical recipe 源文本、cue、shapes registry）
 * 的只读加载器、清单/切面的类型与校验、构建器（`buildLibrary`）与构建产物读取。
 *
 * 消费者：`apps/cli`/`apps/worker` 的 `clay library build` / `clay seed-system`、
 * backend seed/publish、模型 Harness 版本化文档/工作区端口、
 * `apps/renderer` 黄金图回归、`apps/web` 构建期内置 IR。
 *
 * 约束：本包是**数据包**，不依赖 three/React/DOM；不执行 recipe（由 clay-compiler 沙箱执行）；
 * recipe 源文本只供服务端消费，禁止下发客户端。
 *
 * 权威文档：`docs/progress/ai-clay-codegen/implementation/05-content-library.md`。
 *
 * @packageDocumentation
 */

export * from './manifest.js';
export * from './recipes.js';
export * from './build.js';
export * from './golden-manifest.js';
