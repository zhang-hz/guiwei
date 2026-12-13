/**
 * Clay 运行面共享契约：Clay IR 与渲染/内容链仍消费的 revision/生成请求 DTO。
 *
 * 职责：作为 Clay IR 与运行面内容契约的唯一机器可读源（ADR-150），供 API/Worker/渲染端与
 * 契约测试取类型；不依赖 `@guiwei/clay-kit`（kit 的 IR 类型另行导出，二者结构必须一致）。
 *
 * 边界：模型目录/发布/审核/管理台 DTO 已随旧 `/models*` 端点退役删除，新模型库契约见
 * `schemas/model-library.ts`；本文件只保留 `ClayIR`/IR 预算与运行面 revision、生成请求形状。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md`（API/DTO 边界）、
 * `model-library.md` §11（模型库契约）、`docs/architecture/backend/model-library.md`（领域语义）。
 *
 * 约束：IR 单位 cm、Y-up、底部中心为原点、正面 +Z；数字必须有限并在规范化时量化到 4 位小数；
 * IR 预算节点 ≤160、深度 ≤8、部件 ≤48、序列化 ≤256KB；source ≤48KB、三角 ≤80k；
 * 全部 schema 使用 `strictObject`（未知字段 422）；时间 ISO-8601 UTC、id 为 uuid 字符串。
 * 密码学实现（sourceHash/irHash/revisionHash/renderKey/derivativeKey）由 clay-compiler/clay-kit 与
 * 后端 service 提供。
 */
export * from './clay-ir.js';
export * from './clay-dto.js';
