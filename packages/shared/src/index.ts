/**
 * 共享契约包入口。
 *
 * 职责：作为唯一机器可读契约源，向外提供 Zod schema、DTO 类型、稳定错误码、共享枚举、
 * 状态机迁移表与确定性纯函数；客户端与服务端都只从这里消费契约，
 * 禁止在各自工程内定义第二套 DTO、错误码或领域算法。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md`（§2–3、§6、§8）、ADR-150；
 * 前端消费方式见 `docs/architecture/implementation/frontend.md` §5.1。
 *
 * 依赖方向：只依赖标准库、schema 校验库（zod）与 ZIP 编解码库（fflate，Node/浏览器同构）；
 * 禁止依赖数据库驱动、Fastify、React 或浏览器 API，
 * 也禁止反向依赖任何服务端实现包，保证同一份契约既能被 Node 加载也能被打进浏览器包。
 *
 * 分层导出：
 * - 枚举与状态机：`enums.ts`、`state-machines.ts`；
 * - 错误码与警告码注册表：`errors.ts`；
 * - 基础 schema 与柜体结构：`schemas/common.ts`、`schemas/cabinet-structure.ts`；
 * - 域 DTO：`schemas/auth.ts`、`family.ts`、`rooms.ts`、`spaces.ts`、`cabinets.ts`、`containers.ts`、
 *   `items.ts`、`inventory.ts`（后续批次按域继续追加）；
 * - 确定性纯函数：`pure/*`（格位、结构差集、叠放布局、容量、位置与待归位、条码、库存派生）；
 * - 发行物 ZIP 编解码：`release-package.ts`（CLI/UI 共用；fflate + Web Crypto，不依赖 Node API）；
 * - OpenAPI 生成：`openapi/*`（仅服务端脚本与契约测试消费，不进入浏览器入口）。
 *
 * 维护归属：共享契约（contracts）成员；schema 变更必须同批更新接口文档与契约测试，
 * 纯函数语义变更视为契约变更，必须同步 golden 快照。
 *
 * @packageDocumentation
 */

import './zod-config.js';

export * from './enums.js';
export * from './permissions.js';
export * from './state-machines.js';
export * from './errors.js';
export * from './errors-zod.js';
export type {
  AiFailureCodeValue,
  ErrorCodeValue,
  WarningCodeValue,
} from './error-codes.js';
export * from './schemas/common.js';
export * from './schemas/cabinet-structure.js';
export * from './schemas/auth.js';
export * from './schemas/family.js';
export * from './schemas/rooms.js';
export * from './schemas/spaces.js';
export * from './schemas/cabinets.js';
export * from './schemas/containers.js';
export * from './schemas/items.js';
export * from './schemas/taxonomy.js';
export * from './schemas/inventory.js';
export * from './schemas/codes.js';
export * from './schemas/labels.js';
export * from './schemas/catalog.js';
export * from './schemas/search.js';
export * from './schemas/media.js';
export * from './schemas/clay.js';
export * from './schemas/model-library.js';
export * from './schemas/ai.js';
export * from './schemas/notify.js';
export * from './schemas/jobs.js';
export * from './schemas/admin.js';
export * from './schemas/home.js';
export * from './release-package.js';
export * from './ai/index.js';
export * from './dto/index.js';
export * from './pure/cell.js';
export * from './pure/structure.js';
export * from './pure/layout.js';
export * from './pure/capacity.js';
export * from './pure/location.js';
export * from './pure/barcode.js';
export * from './pure/inventory.js';
export * from './pure/label-code.js';
export * from './pure/label-payload.js';
export * from './pure/label-media.js';
export * from './pure/user-agent.js';
export * from './pure/named-color.js';
export * from './pure/item-color.js';
export * from './pure/container-color.js';
