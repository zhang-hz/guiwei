# @guiwei/shared — 共享契约包

唯一机器可读契约源（ADR-150）。服务端、Worker、CLI 与前端都只从这里消费契约、错误码、枚举与共享纯函数。

## 职责与目录

```text
src/
  enums.ts                 全量枚举取值（角色、状态、任务类型、AI 能力、降级模式、任务阶段词典）
  state-machines.ts        状态机迁移表（jobs/runs/上传/导出/发布/内容/通知/邀请/会话/物品）与迁移判定
  errors.ts                稳定错误码注册表（HTTP 状态、文案 key `errors.<CODE>`）、警告码注册表
  zod-config.ts            Zod 中文文案本地化（进程级显式配置）
  schemas/
    common.ts              标识/时间、Problem+JSON、Capacity、UnitChain、分页、排序白名单、BooleanQuery、幂等/ETag 头语义、SSE 事件
    cabinet-structure.ts   柜体结构值对象 guiwei.cabinet/2（分区/行/格位、比例与规模校验）
    auth.ts                认证：注册/Passkey/密码/恢复码/邀请接受/会话
    family.ts              家庭、成员、邀请、家庭设置（families.settings）与偏好
    rooms.ts               房间 CRUD 与排序
    spaces.ts              格位与收纳盒共享 DTO（CellDTO/ContainerDTO/容器查询）
    cabinets.ts            柜体、结构 validate/apply、场景聚合、位置树与结构修订
    containers.ts          格位内收纳盒创建/修改/移动/删除/叠放/详情
    items.ts               物品、照片、历史、收藏、借还（P1）、模型绑定
    inventory.ts           库存、批次、流水、FEFO 建议与拆包（P1）
    catalog.ts             商品目录、条码解析与家庭商品（合并/导入导出为 P1）
    search.ts              关键词/拼音/别名检索与建议
    media.ts               上传会话、状态、完成与派生资产、分片（P1）
    model-document.ts      唯一模型格式 ModelDocument（参数/装配/风格/编译契约与引用校验）
    models.ts              模型条目/审查/发布/回滚/基础形状（P1）
    ai.ts                  AI 识别/补全/收纳建议/找物/用量/语音（部分 P1/P2）
    notify.ts              通知与提醒规则
    jobs.ts                异步任务查询与 SSE 引用
    admin.ts               管理台统计/批量/导出/任务/审计/存储
    home.ts                首页聚合
  pure/
    cell.ts                格位确定性生成、cellKey 编解码
    structure.ts           结构迁移格位差集（保留/新增/移除）
    layout.ts              叠放布局归一化、硬约束校验、预设生成
    capacity.ts            件位容量估算（只展示，不裁决）
    location.ts            格位标签、位置路径、待归位派生
    barcode.ts             EAN-13/EAN-8/UPC-A/UPC-E 规范化与校验位
    inventory.ts           低库存/临期/过期派生、FEFO、计量链换算、库存不变量
  openapi/                  OpenAPI 3.1 生成：注册项类型、构建器、基础/域组件、端点注册、文档组合根
  dto/index.ts             前端消费的生成类型入口（ApiSchema/ApiPaths），来源 src/dto/generated/schema.ts
  dto/generated/          openapi-typescript 生成物（禁止手改；pnpm -w openapi:types 重新生成）
  test/contract/           schema 级契约测试基座（示例生成器 + 147 操作/310 组件示例校验）
scripts/
  generate-openapi.ts      生成 packages/shared/openapi.json；`--check` 供漂移门禁使用
openapi.json               生成物（提交到仓库，由脚本生成，不手改）
src/**/*.test.ts           单元测试与域契约测试（golden + fast-check 属性测试；不进入构建产物）
```

## 边界

- 只依赖标准库与 schema 校验库（zod）；禁止依赖数据库驱动、Fastify、React 或浏览器 API。
- 禁止反向依赖 `@guiwei/backend`、`@guiwei/harness` 或 `@guiwei/model-runtime`。
- 单位约定：尺寸用厘米、容量用件位、金额用最小货币单位、时间为 UTC；日期型用家庭时区自然日 `YYYY-MM-DD`。
- 公开导出必须带中文 TSDoc；schema 变更必须同批更新权威文档与契约测试。
- 容量只展示、不裁决（ADR-131）；待归位是派生结果而非状态列；错误码未注册不得上线。

权威文档：`docs/architecture/implementation/data-and-api.md`、`docs/architecture/decisions.md`（ADR-150）。


## 公共 API 与子路径导出

包入口（`@guiwei/shared`）是完整契约面（Zod schema、DTO 类型、OpenAPI 生成类型、AI 内核、纯函数）；
它会把 `zod` 与 `zod-config` 一起带入引用方模块图。浏览器首屏与数据层请按子路径按需导入：

| 子路径 | 内容 | 是否引入 zod |
|--------|------|--------------|
| `@guiwei/shared/http` | HTTP 协议常量（`API_BASE_PATH`/`API_HEADERS`/`PROBLEM_CONTENT_TYPE`/`SESSION_COOKIE_NAME`/`IDEMPOTENCY_TTL_HOURS`）、弱 ETag 纯函数（`formatVersionEtag`/`parseVersionEtag`/`formatContentEtag`）、排序白名单与 SSE 心跳常量 | 否 |`r`n| `@guiwei/shared/pure` | 格位/结构/布局/容量/位置/条码/库存派生等确定性纯函数 | 否 |
| `@guiwei/shared/permissions` | `PermissionTag` 与角色→权限矩阵、`roleSatisfiesPermission` | 否 |
| `@guiwei/shared/errors` | 错误码/警告码/AI 失败分类常量、HTTP 状态与文案 key | 否 |
| `@guiwei/shared/error-codes` | 同上（语义更明确的别名） | 否 |
| `@guiwei/shared/enums` | 枚举常量（当前实现基于 Zod 枚举，会引入 zod） | 是 |
| `@guiwei/shared/ai` | AI 内核契约：工具/命名空间/Profile/Skill/部署配置解析 | 是（服务端用） |
| `@guiwei/shared/schemas/*` | 单域 Zod schema（如 `schemas/items`），供按需校验 | 是 |

- `sideEffects` 只标记 `dist/zod-config.js`（Zod 中文文案的显式进程级副作用），其余模块可安全 tree-shaking。
- `http` / `pure` / `permissions` / `errors` 四个子路径的编译产物经构建后不含 `zod` 导入（可在 `dist/*.js` 中复核）。

## 运行与验证

```powershell
pnpm -w lint                 # 静态检查
pnpm -w typecheck            # tsc -b 全工作区
pnpm -w test:unit            # 根 vitest（含本包全部单元测试）
pnpm -w openapi:generate     # 生成 openapi.json
pnpm exec tsx packages/shared/scripts/generate-openapi.ts --check   # 生成物漂移检查
pnpm --filter @guiwei/shared exec vitest run --coverage             # 本包覆盖率（阈值见 vitest.config.ts）
```
