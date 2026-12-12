# 库存、批次与商品目录（Inventory & Catalog）

> 定位：库存与商品目录的**服务端权威设计**：计量链、批次/有效期、流水、低库存与到期提醒、条码查询与商品目录、管理台批量边界。物理表见 [persistence.md](./persistence.md)（表名以该文为准）；端点总表见 [api.md](./api.md)；实体全景见 [domain-model.md](./domain-model.md)。
>
> 需求追溯：[需求分析](../requirements-analysis.md) FR-501～FR-505（库存/批次/提醒/集合边界）、FR-601～FR-605（扫码/目录/管理台 CRUD/隐私）、FR-1001（站内提醒）、FR-1204（三端共享 Core）、NFR-106（库存 P95 ≤150ms）、NFR-406（业务规则只实现一次）、C-07（批次与有效期）、C-08（目录可关闭）、A-05（目录覆盖假设）、OQ-05（批次默认策略）。

## 1. 目的与范围

- **覆盖**：物品「有多少、按什么单位计、哪些批次、何时过期、最近如何变化」；商品目录作为扫码录入的查询加速器；管理台受控批处理。
- **不覆盖**：摆放与容量（[placement-and-capacity.md](./placement-and-capacity.md)）、文件与模型（[media-and-models.md](./media-and-models.md)）、AI 识别（[search-and-ai.md](./search-and-ai.md)）。
- **设计立场**：
  1. 库存是**可选能力**：没有库存记录的物品按普通计数/集合处理；**服务端唯一真源**，客户端只提交「意图 + 期望版本 + 幂等键」，数量与批次由服务端计算。
  2. **一切变更以流水为中心**：数量不允许被直接覆盖，只能通过对账型操作 + 不可变流水表达。
  3. **批次对所有物品开放**（ADR-140）：`item_lots` 以 `item_id` 为键；库存型物品有批次时剩余量必须由批次汇总，无批次行时按剩余量直接记账。
  4. **目录只是查询加速器**：未收录、超时、限流都不阻塞录入，手动填写始终可用。
  5. **三端同一 Core**：iPhone/iPad/PC 共用领域模型、库存处理器（`core/stock`）与商品目录；扣减、换算、派生只实现一份。客户端 Core 是服务端规则的确定性副本，PC 管理台只编排 Core 与 API，不重写扣减规则。

## 2. 术语与单位

| 术语 | 定义 | 示例 | 注意 |
|------|------|------|------|
| 外包装 `outer` | 最外层可整件补货的包装 | 箱、提、袋 | 用户补货语言 |
| 内包装 `inner` | 拆开外包装后的独立包装 | 包、瓶、盒、板 | 默认库存计量层 |
| 最小单位 `base` | 实际消耗/使用的最小计量 | 抽、片、节、只 | 与库存计量单位可不同 |
| 计量链 `unitChain` | 外→内→最小的整数换算链 | 1 箱 = 24 包 = 2400 抽 | 固定三层，因子为正整数 |
| 库存计量单位 `unit` | 记账所用单位，必须等于计量链 `level` 所指层的标签值 | 包 | 所有数量列、流水均以此计 |
| 账面总量 `total` | 累计入账量（历史基准，用于「剩 17 / 共 24」） | 24 | 不用于判断是否可扣减 |
| 当前剩余 `remaining` | 当前可用数量，唯一可扣减口径 | 17 | 派生低库存、可用判断 |
| 批次 `lot` | 一次入库形成的一批同有效期数量 | 2026-06 生产 · 2027-06 到期 | `expiresAt` 可空；数量恒 >0 |
| 有效期 `expiresAt` | 自然日（date，家庭时区） | 2027 年 6 月 30 日 | 非批次物品用 `items.expiresAt` |
| 临期 / 过期 | 到期日落在提醒窗口内 / 已早于今天 | 窗口 30 天 | 过期不等于自动扣减 |
| FEFO | 先到期先出（First Expired First Out） | 先扣最早到期批次 | 自动分配 + 可选强制 |
| 库存流水 `StockLog` | 不可变的库存变更记录 | 取用 -1 包 | 修正用反向分录 |
| 商品目录 / 家庭商品 | 条码 → 商品参数的只读参考数据；家庭自建条目优先 | EAN-13 → 抽纸 | 不是库存，命中只做预填 |
| 件位 `point` | **容量展示**单位，只显示占用估算，不构成写入限制 | 层板默认展示 6 件位 | 与库存单位正交 |

> 单位纪律：库存数量使用 `unit` 整数计数；容量使用「件位」；尺寸 `cm`；时间戳 ISO-8601 UTC；有效期家庭时区 `date`。`remaining` 只出现在库存 DTO，`usedPoints/capacityPoints/over/displayOnly` 只出现在容量 DTO。

## 3. 领域模型

### 3.1 关系

```text
Item 1 ── 0..1 ItemInventory 1 ── 0..N InventoryLot
                 └── 0..N StockLog
catalog_products（system / third_party_cache / family）── product_barcodes
catalog_lookup_cache 按条码缓存第三方查询；Item.barcode 只是快照，不建外键
```

- 一个 `Item` 至多一条库存记录（`item_inventory.item_id` 唯一），便于行级锁与乐观锁。
- `Product` 与 `Item` **无外键**：扫码只把目录字段**快照**写入物品，目录变化不影响历史物品。
- 库存、批次、流水均带 `family_id`，查询强制家庭作用域（见 [persistence.md](./persistence.md)）。

### 3.2 计量链与包装

```ts
type UnitLevel = "outer" | "inner" | "base";
interface UnitChain {
  outer: string;                      // 外包装标签，如 "箱"
  inner: string;                      // 内包装标签，如 "包"
  base: string;                       // 最小单位标签，如 "抽"
  perOuter: number;                   // 1 外 = 24 内
  perInner: number;                   // 1 内 = 100 最小
  level: UnitLevel;                   // 记账层；inventory.unit 取该层标签值
}
// Item.packaging 直接存放 UnitChain（可空）；「10 包/提」等描述写在物品备注/规格，不进入计量链
```

计量链采用平铺形状（三个包装层各一个标签字段），与 [数据与接口契约](../implementation/data-and-api.md) §6.5 的 `UnitChain` 一致。

换算只允许沿链按整数因子换算：`outer→inner = perOuter`、`inner→base = perInner`、`outer→base = perOuter×perInner`。因子由用户确认；目录快照可带建议因子，用户可改。

### 3.3 库存记录

```ts
interface ItemInventory {
  itemId: string;
  remaining: number;      // 当前剩余，>=0
  total: number;          // 累计入账量，>= remaining
  unit: string;           // 必须等于 unitChain[level] 的标签值
  lowThreshold?: number;  // 缺省派生
  version: number;        // 乐观锁，每次写 +1
  updatedAt: string;
}
```

- 数量为整数（列类型 `numeric(12,2)`，业务约束整数值，禁止小数件数）。
- `lowThreshold` 缺省派生：`max(1, round(total × lowRatio))`，`lowRatio` 家庭默认 0.25，可按品类覆盖（食品 0.2、耗材 0.3）；派生函数 `stockState()` 唯一实现。
- 库存记录可空（普通计数物品）；`unit` 不可静默变更，改单位走「换单位」迁移（校验批次可整除、写调整流水、审计）。

### 3.4 批次

- `item_lots` 以 `item_id` 为键，**所有物品都可填批次**（ADR-140）；库存型物品的 `remaining = Σ item_lots.quantity`，非库存型物品的批次只记录批号/到期/数量信息，不参与低库存派生。
- 同物品同 `batch_no + expires_at` 视为同一批次（`UNIQUE NULLS NOT DISTINCT`）；不同有效期必须分开；`quantity > 0`，归零即删除批次行（流水保留审计），不设 `depleted/voided` 状态。
- 首次启用批次记账时，必须把当前 `remaining` 一次性转为「初始批次」并写 `adjust` 流水，避免批次汇总与剩余量分叉。
- 批次字段：`batch_no`（可空）、`expires_at`（可空，自然日）、`quantity`（>0 整数）、`note`（可空）、`version`。

### 3.4.1 计量与包装补充

- 三层计量示例：`1 箱 = 24 包（perOuter）= 2400 抽（perInner=100）`；库存记账层由 `level` 指定，必须是 `outer/inner/base` 之一，`unit` 取该层标签值（如 `level="inner"` 时 `unit="包"`），所有数量列与流水均以该层计。
- 换算只允许沿链按整数因子：`outer→inner = perOuter`、`inner→base = perInner`、`outer→base = perOuter×perInner`；因子由用户确认，目录建议可改。
- 示例语义：一箱 24 包已用 7 包 → `total=24/remaining=17`；6 节电池装进玩具 2 节 → 取用后 `remaining=4`；一组 8 本绘本是集合（无 `item_inventory`），不做库存扣减。
- `packaging.level` 所指层的标签与 `inventory.unit` 默认一致；按「抽」计量、按「包」补货时通过单位链换算，不允许静默换单位（换单位走迁移 + adjust + 审计）。

### 3.5 流水

```ts
type StockAction = "in" | "out" | "adjust";   // 与持久化 CHECK 一致
interface StockLog {
  id: string; itemId: string; inventoryId: string;
  action: StockAction;
  amount: number;         // 带符号：out 为负、in 为正、adjust 为差值
  note?: string;          // 备注；结构化原因（repack/void_lot/init_lot）放前缀
  byMemberId?: string;    // 系统任务用固定系统主体
  requestId: string;      // 跨批次多条流水共享
  at: string;
}
```

- append-only：应用层禁止 UPDATE/DELETE（数据库权限/触发器兜底），修正必须新增反向分录。
- **跨批次取用**：每个批次各写一条 `out` 流水（数量为该批扣减量），共享同一 `requestId`；不设分配子表，避免第二真相。
- 拆包 = 单位向下切换 + 数量换算 + `adjust`（note=repack），不新增 action；作废批次 = 扣减到 0 并删除批次行 + `adjust`（note=void_lot，原因必填、写审计）。

### 3.6 提醒

```text
reminders(id, family_id, type, target_type, target_id, rule, enabled, next_run_at)
notifications(id, family_id, member_id, kind, target_type, target_id, title, body,
              state(unread|read|dismissed|handled), dedupe_key, created_at, read_at)
```

- 提醒是派生状态的**物化投影**：数量与有效期永远以库存/批次为准；关闭/延后只改 `notifications.state`，不回写库存。
- 去重键 `dedupe_key = "${kind}:${targetId}:${localDate}"` 由数据库唯一约束保证同一实体同一天最多一条；成员共享提醒，首页提醒卡是唯一汇入口，物品详情与列表复用同一派生状态；调度见 [jobs-and-events.md](./jobs-and-events.md)。

### 3.7 商品目录

```ts
interface CatalogProduct {
  id: string;
  scope: "system" | "third_party_cache" | "family";  // family 必须有 familyId
  familyId?: string;
  name: string; brand?: string; category?: string;
  specs: { label: string; value: string }[];
  packaging?: UnitChain;          // 建议包装
  suggestedStock?: number; suggestedPlace?: string;
  color?: string; sizeCm?: [number, number, number]; tags?: string[];
  status: "active" | "deprecated" | "merged"; mergedIntoId?: string;
}
```

- 全局缓存、第三方缓存与家庭商品**同表分 scope**：家庭修正不污染其他家庭、不回写第三方；`product_barcodes` 维护条码映射（一商品可多条码）。
- 查询优先级：家庭商品 → 缓存（未过期）→ provider 实时查询；同一条码可对应多条物品记录，条码不携带剩余量/有效期/价格（FR-603）。

## 4. 不变量

| ID | 不变量 | 校验点 | 违反时 |
|----|--------|--------|--------|
| INV-STOCK-1 | `0 ≤ remaining ≤ total`；存在批次行时 `remaining = Σ lot.quantity` | 所有库存写操作事务内 | 409 `STOCK_CONFLICT` 或 422；内部断言失败不返回半成品 |
| INV-STOCK-2 | 每次数量变化恰有流水；跨批次每个批次一条、共享 `requestId`；流水不可变 | 事务提交前断言 | 事务回滚 + 告警 |
| INV-STOCK-3 | 并发取用不超取；同幂等键重放不重复扣减 | 行锁 + 幂等表 | 409 `STOCK_INSUFFICIENT` / 重放返回首次结果 |
| INV-STOCK-4 | 低库存/临期/过期口径全端一致，由共享函数唯一实现 | 首页/列表/详情/管理台/提醒 | 口径不一致视为缺陷 |
| INV-STOCK-5 | 批次 `quantity > 0`，归零即删除；有效期快照不随物品改动 | 批次写 | 422 `LOT_STATE_INVALID` |
| INV-STOCK-6 | 库存型物品的 `quantity` 是 `remaining` 的派生显示值，同事务写入；客户端不可单独改 | items PATCH 与库存写路径 | 422 `QUANTITY_MANAGED_BY_INVENTORY` |
| INV-STOCK-7 | `inventory.unit` 必须等于计量链 `level` 所指层的标签值；换算因子为正整数 | 库存创建/更新 | 422 `UNIT_CHAIN_INVALID` |
| INV-STOCK-8 | 过期/临期是派生状态，不改变数量；默认仅提示，不阻止取用 | 读取时派生 | —（可提示） |
| INV-STOCK-9 | 有批次时未指定批次按 FEFO 自动分配；无可用批次则拒绝 | 取用事务 | 409 `STOCK_INSUFFICIENT` |
| INV-STOCK-10 | 同一物品库存记录唯一；跨家庭资源按不存在处理 | 唯一约束 + 家庭作用域 | 404（见 [domain-model.md](./domain-model.md) INV-TEN-1） |

> 批次口径：采用「批次剩余量」口径（`Σ lot.quantity = remaining`）。若改用「批次累计入库量」口径，则对应不变量为 `total ≤ Σ lot.received`；两种口径不得混用，切换需一次性迁移并审计。

## 5. 操作语义与事务

### 5.1 操作清单

> 写操作携带 `If-Match`（`version`）与 `Idempotency-Key`；重放响应头 `Idempotent-Replayed: true`；路径为语义示意，以 [api.md](./api.md) 为准。

| 操作 | 接口语义 | 效果 | 前置校验 |
|------|----------|------|----------|
| 取用 `take` | `POST /items/{id}/inventory/take {amount, note}` | `remaining -= amount`；有批次按 FEFO 分配 | 正整数；`amount ≤ remaining` |
| 补货 `restock` | `POST .../restock {amount, batch?, expiresAt?, note}` | `total/remaining += amount`；写 in | 启用批次时给批次或建默认批次 |
| 盘点 `adjust` | `POST .../adjust {remaining, note, lotCounts?}` | 差额写 adjust；`total = max(total, remaining)` | note 记录原因；批次不能转负 |
| 拆包 `repack` | `POST .../repack {from, to, count}` | 单位下切 + 换算 + adjust（note=repack） | 整除；目标层低于当前层 |
| 拆零（集合拆分） | `POST /items/{id}/split` | 仅对**无库存语义**的集合开放 | 无库存记录 |
| 作废批次 | `PATCH .../inventory/lots/{lotId}`（quantity 置 0） | 批次扣减到 0 并删除；写 adjust | 原因必填、写审计 |
| 修改阈值 | `PATCH .../inventory {lowThreshold, version}` | 只影响派生提醒 | 阈值 ≥0 |
| 启用批次 | `POST .../inventory/lots`（首批次） | 当前 remaining 转初始批次 + adjust | 尚无批次行 |

### 5.2 事务与并发

```text
BEGIN
 1. 读取 item（校验家庭、deleted_at）与 item_inventory FOR UPDATE  -- 单物品串行化点
 2. 幂等检查：idempotency_keys 命中 → 返回首次结果（replayed=true）
 3. 版本检查：`If-Match` 与 inventory.version 不一致 → 409 STOCK_CONFLICT（附当前）；缺 `If-Match` → 428
 4. 计算 delta；有批次时按 FEFO 选批次并 FOR UPDATE（按 lot.id 升序防死锁）
 5. 写 stock_log（跨批次多条）；更新 lots（归零删除）；更新 remaining/total/version+1
 6. 同步 item.quantity；写审计与 jobs（提醒重算、搜索重索引）
 7. 断言 INV-STOCK-1/2/5，失败 RAISE → 回滚
COMMIT
```

- **串行化**：同一物品以 `item_inventory` 行锁串行化，批次是被锁子资源；库存写频率低，行锁成本可控。
- **乐观锁保留**：返回 409 并附当前值，解决**交互冲突提示**；行锁解决正确性。
- **重试与批量**：事务 `statement_timeout` 3s；客户端只对网络错误/5xx 用同一幂等键重试 ≤2 次（409/422 不重试）；批量取用单请求 ≤100 行、逐行独立事务并返回逐行结果，不做跨行原子，部分成功显式列出。

### 5.3 `quantity` 同步规则

| 场景 | `quantity` 语义 | 规则 |
|------|-----------------|------|
| 无库存记录 | 集合件数 | 独立维护；可拆分 |
| 库存型，展示单位 = `unit` | 展示件数 | 恒等于 `remaining`，同事务派生写入 |
| 库存型，展示单位不同（按抽展示、按包记账） | 折算值 | `quantity = remaining × factor(unit→展示层)`；只读派生 |
| 用户直接改 `quantity` | — | 拒绝（422），引导取用/补货/盘点 |

### 5.4 失败与错误码

| 场景 | HTTP | code | 客户端行为 |
|------|------|------|------------|
| 扣减超过剩余 | 409 | `STOCK_INSUFFICIENT` | 提示剩余量并允许改数量；不静默截断 |
| 版本/并发冲突 | 409 | `STOCK_CONFLICT` | 刷新库存卡后重试 |
| 同幂等键不同请求体 | 409 | `IDEMPOTENCY_KEY_REUSED` | 丢弃本地重试，重新生成键 |
| 单位/批次非法 | 422 | `UNIT_CHAIN_INVALID` / `LOT_STATE_INVALID` | 表单内联错误 |
| 物品无库存能力 | 422 | `INVENTORY_NOT_ENABLED` | 引导先启用库存 |
| 已删除/跨家庭 | 404 | `NOT_FOUND` | 返回列表并刷新 |

> 错误码全集与 Problem+JSON 结构以 [api.md](./api.md) 为准；本表仅列库存模块使用的稳定 code。

### 5.5 FEFO

- 未指定 `lotId` 时自动 FEFO：`ORDER BY expires_at NULLS LAST, created_at ASC, id ASC`。
- `GET /items/{id}/lots/fefo-suggestion` 返回「该次取用将从哪些批次扣多少」，仅建议，以事务结果为准。
- 过期批次默认仍参与扣减（用户可消耗临期品），UI 强提示；家庭可配 `expiredLotPolicy=block`（默认 `warn`）。

## 6. 有效期、临期与提醒

### 6.1 派生口径

| 状态 | 判定（`today` = 家庭时区当天） | 说明 |
|------|-------------------------------|------|
| `ok` | 无有效期或全部 `≥ today + warnDays` | 有批次看批次，否则看 `items.expiresAt` |
| `expiring` | 存在剩余批次/物品满足 `today ≤ expiresAt < today + warnDays` | 窗口按品类/家庭配置 |
| `expired` | 存在剩余批次/物品 `expiresAt < today` | 优先级高于 `expiring` |
| `no_expiry` | 全部无有效期 | 不产生到期提醒 |

- 物品级状态取最严重项：`expired > expiring > ok > no_expiry`；有批次行时只看批次，避免重复表达。过期/临期**不自动扣减、不自动删除**；低库存与到期是两套独立提醒。派生函数 `stockState(inventory, lots, now)` 放 `packages/shared/inventory`，全端共用。

### 6.2 时区与日期边界

- `expiresAt` 是自然日；「今天」用家庭 `timezone`（默认 `Asia/Shanghai`）计算，服务端时钟始终 UTC。禁止转成 `T00:00:00Z` 后与 `now()` 比较（东八区会产生 8 小时偏差）。
- 提醒按家庭本地日期扫描，`dedupe_key` 去重；时区变更后重新派生，历史已关闭的提醒不重开。
- 提醒文案用「还有 N 天过期」而非绝对日期推断，避免时区切换歧义。

### 6.3 站内提醒管线

```text
Worker 定时器每 15 分钟触发 notify.reminder.scan（见 jobs-and-events）
 → 按家庭时区判断当前扫描点（如每日 08:00 后首次）→ 查 low/expiring/expired（stockState）
 → 写 notifications（dedupe_key 唯一去重）→ 写 jobs
 → 首页卡聚合由 GET /home/summary 返回；明细 GET /notify/notifications；read|dismiss 只改 state
```

- 提醒为**站内**能力，不依赖 Web Push；任务失败次日重跑，保留「上次成功扫描日期」用于告警；首页卡最多 5 条，家庭可关闭某类提醒（`reminders.enabled`，可审计）。

## 7. 商品目录与条码

### 7.1 条码校验与规范化

| 步骤 | 规则 | 失败响应 |
|------|------|----------|
| 规范化 | 去空格/连字符；全角转半角 | 422 `BARCODE_INVALID` |
| 识别制式 | EAN-13/EAN-8/UPC-A/UPC-E；UPC-A 补 0 为 13 位后统一存储；UPC-E 只接受 8 位扩展形态（数制位+6 数据位+校验位），6 位压缩形态按制式不支持拒绝 | 422 `BARCODE_SYMBOLOGY_UNSUPPORTED` |
| 校验位 | 模 10 加权校验，失败不查询 | 422 `BARCODE_CHECKSUM_FAILED` |
| 存储 | 13 位数字字符串 + 原始输入；无码商品允许空 | — |

- 校验函数 `validateBarcode(raw)` 放 `packages/shared/catalog`，前端提示与服务端拒绝同源；未知但格式合法的条码允许创建物品。
- UPC-E 不做补零或猜测展开：6 位压缩形态直接返回 422 `BARCODE_SYMBOLOGY_UNSUPPORTED`；8 位扩展形态先按 EAN-8 校验，失败再按 UPC-E 展开校验，展开后统一存 13 位。

### 7.2 查询流程与快照

```text
扫到条码 → 规范化/校验 → GET /catalog/resolve?barcode=
 → 家庭商品（scope=family）→ 系统/缓存未过期 → provider 实时查询 → 写缓存
 → 未收录 → 200 {status:"miss", product:null, fallback:"manual"}
 → provider 失败/超时/限流 → 200 {status:"unavailable", fallback:"manual"}
用户确认 → 写 Item + packaging + inventory 初值（目录快照 + 用户修改）
```

- 命中只返回**可编辑的预填快照**；用户确认后的值以物品为准，不反向写目录；响应为 `{barcode, format, status(hit|miss|unavailable), product?, fallback}`（细节以[数据与接口契约](../implementation/data-and-api.md) §7 为准）。
- 再次扫码优先提示「家里已有同款 N 件」，允许直接取用/补货而非强制新建。

### 7.3 第三方目录适配器

```ts
interface CatalogProvider {
  readonly name: string;
  lookup(barcode: string, signal: AbortSignal): Promise<CatalogProduct | null>;
  healthCheck?(): Promise<boolean>;
}
interface CatalogAdapter { lookup(barcode: string): Promise<CatalogLookupResult> } // 家庭商品→缓存→provider 链
```

| 关注点 | 设计 |
|--------|------|
| 调用方 | 仅用户扫码/管理台补录时按需调用；后台不批量预取（成本与隐私） |
| 超时 | 总预算 ≤900ms：连接 300ms、单 provider 600ms；到点中止并降级 |
| 重试 | 用户路径 ≤1 次（仅网络/5xx），429 不重试；后台补录 3 次退避 |
| 熔断 | 连续 5 次失败/60s 或失败率 >50% → 打开 5 分钟，期间走缓存/手动 |
| 限流 | 每家庭 30 次/分钟；provider 配额不足时降级并告警 |
| 缓存 | 正命中 90 天；未收录负缓存 7 天；家庭商品永久直到停用 |
| 一致性 | 缓存只是加速；过期重查；provider 变化不回溯已保存物品 |
| 可观测 | 命中率、字段缺失率、超时率、熔断状态、provider 错误码；只记条码长度/哈希 |
| 失败回退 | 永远返回可手动填写的降级结果；不因目录不可用阻塞新增物品 |

### 7.4 隐私与数据出境

- **最小化外发**：只发送规范化条码；不发送照片、物品名、位置、家庭成员、备注。目录查询不调用 AI。
- **披露与开关**：隐私说明列出第三方商品库用途与数据出境事实；家庭级 `CATALOG_ENABLED` 可关闭，关闭后仅用家庭商品 + 缓存 + 手动。
- **条款与生命周期**：接入前确认商用许可、缓存条款、数据留存与再分发限制（provider 列表与协议版本纳入配置与审计）；缓存只含公共字段，家庭商品随家庭导出/注销处理，缓存按 TTL 清理。

### 7.5 家庭商品 CRUD 与管理台边界

| 操作 | 接口语义 | 边界 |
|------|----------|------|
| 新建家庭商品 | `POST /catalog/family-products` | 条码可选；同名同规格提示可能重复，允许继续 |
| 修改 | `PATCH /catalog/family-products/{id}` | 乐观锁；已保存物品的历史不受影响 |
| 停用/软删 | `DELETE .../{id}`（status=deprecated） | 物品保留原快照，不指向目录 |
| 合并重复 | `POST /catalog/products/{id}/merge {intoId}` | 仅同 scope=family；迁移条码映射，写审计 |
| 条码冲突 | 新增时同条码已有家庭商品 | 409 `PRODUCT_BARCODE_EXISTS`，提供「使用已有/另建」 |
| 同款提示 | 条码或「名称+品牌+规格」相似度 | 只提示不阻止；给数量与跳转链接 |
| 补录未收录 | 查无结果 → 手动填写 → 保存家庭商品 | 后台标记待补录清单 |

- 管理台可只读浏览全局/第三方缓存，纠错一律落在家庭商品层；写操作要求 `editor` 以上，合并/停用要求 `admin` 并写审计。

### 7.6 识别输入与字段映射（合并自旧条码/商品文档）

**识别输入**：识别只输出 `barcode` 字符串，后续流程与具体采集方式无关。

| 方式 | 适用 | 说明 |
|------|------|------|
| PWA 相机 + `BarcodeDetector` | iOS Safari 17+ / Chrome | 能力检测后启用；不支持时降级为手动输入 |
| 系统相机扫码 | 任意手机 | 扫到后通过分享/链接把条码带入 PWA（`?barcode=`） |
| USB / 蓝牙扫码枪 | PC 管理台/仓库场景 | 键盘输入事件；EAN-13 校验通过后查询 |
| 手动输入 | 兜底 | 13 位校验，错误给出具体原因 |

**Product → Item 映射（扫码/目录命中后）**：

| 商品字段 | Item 字段 | 规则 |
|----------|-----------|------|
| `name` / `brand` / `category` | 同名 | 直接预填，可编辑；保存时对目录做快照 |
| `specs` | `Item.specs` | 原样写入并在详情展示 |
| `packaging`（UnitChain） | `Item.packaging` | 写入包装层级；`inventory.unit` 必须等于 `level` 所指层的标签值 |
| `suggestedStock` | `item_inventory.total / remaining` 初值 | 默认两者相等；用户可改总量 |
| `color` / `sizeCm` | 模型建议与 `dimensionsCm` | 用户确认后绑定；`sizeCm` 转 cm 存储 |
| `barcode` | `Item.barcode` | 保留以便下次扫码复用；同款提示「家里已有 N 件」 |
| `suggestedPlace` | 位置选择器默认值 | 仅提示，不直接落位，不校验真实格位 |
| `tags` | `Item.tags` | 预填可编辑 |

- 保存后 Item 与手动录入完全一致，扫码不是特殊物品类型；目录变更不回溯历史物品。
- 商品字段：`specs`（label/value）、`packaging`、`suggestedStock`、`suggestedPlace` 均只作建议；目录本身不携带剩余量/有效期/价格。
- 条码制式支持 EAN-13/EAN-8/UPC-A/UPC-E；UPC-A 补 0 统一存储；UPC-E 仅接受 8 位扩展形态，6 位压缩形态按制式不支持拒绝；校验位失败不查询 provider。
- 隐私：不上传商品图；只发送规范化条码；目录开关关闭后仅家庭商品 + 缓存 + 手动。

## 8. 管理台批量操作

| 操作 | 允许 | 限制 | 审计/回滚 |
|------|------|------|-----------|
| CSV 导入商品 | 是 | ≤5000 行；UTF-8；逐行校验；先 dry-run 差异报告 | 报告留存；`fileHash + rowKey` 幂等 |
| CSV 导入期初库存 | 是 | 每行走补货/建批次；行内容哈希幂等 | 行级错误；按块事务 |
| 批量调整库存 | 是 | ≤200 行/请求；每行原因；整单事务 | 每行写 adjust；报告含前后值 |
| 批量设置阈值 | 是 | 只改派生参数，不动数量 | 写审计；可导出 |
| 批量改分类/标签/位置 | 位置批量 ≤100 行 | 逐行位置合法性校验；容量只提示；部分成功显式报告 | 逐行写 item_moves |
| CSV 导出 | 是 | 按筛选；含单位与流水摘要；不含密钥 | 异步任务，链接短期有效 |
| 批量删除物品 | 仅回收站（软删） | 库存与批次随物品软删，不物理删除 | 30 天可恢复；恢复校验不变量 |
| 直接改 remaining | 否 | 唯一入口是盘点/取用/补货 | 管理台也不提供覆盖数量 |
| 改流水 / 跨家庭 | 否 | append-only / 404 | 修正用反向分录；告警可疑访问 |

- 批量接口返回 `{requestId, total, succeeded, failed, rows:[{index, code, message}]}`，失败不吞行；CSV 拒绝公式注入前缀（`= + - @`）、字段长度上限、文件 ≤10MB，导入先落暂存再校验。

## 9. 备选与取舍

| 关注点 | 候选 | 结论 | 理由 | 重访条件 |
|--------|------|------|------|----------|
| 库存存储 | 独立表 vs `items.inventory` JSONB | **独立表 `item_inventory`** | 行锁、约束、流水引用、低库存查询需列化 | 若库存语义被证明过度复杂，可隐藏 UI 但保留表 |
| 批次 | 独立表 vs JSONB vs 单到期日 | **独立 `inventory_lots`** | 并发扣减、临期索引、FEFO；单字段无法表达多批次 | 家庭从不使用批次时只用 `items.expiresAt` |
| 过期处理 | 派生 vs 定时物化 | **派生 + 提醒物化** | 数量与过期解耦；提醒需去重记录 | 过期查询成为主路径且数据量巨大时物化 |
| 单位链 | 固定三层 vs 任意 N 层 | **固定三层** | 家庭语言稳定、换算简单、UI 可控 | 出现「箱→提→包→抽→片」真实需求 |
| 取用并发 | 行锁 vs 纯乐观 | **行锁 + 版本号** | 防丢失更新；版本号用于冲突提示 | 单物品热点极高时考虑异步扣减（不预期） |
| 目录来源 | 第三方为主 vs 自建为主 | **自建优先、第三方补全** | 家庭商品可纠正本地化差异；第三方条款不可控 | provider 覆盖高且条款稳定后降低自建成本 |
| 提醒渠道 | 站内 vs Web Push | **站内（首页卡）** | 自托管环境通知权限不稳定 | 用户明确要求推送且真机验收通过 |
| 批量导入 | 同步 vs 异步 | **>500 行异步，≤500 行同步** | 交互与超时折中；报告可追溯 | 常态超过万行时全异步 |

## 10. 边界与扩展点

> 以下为能力边界与扩展触发条件，不进入当前实现依据；重访条件见[架构决策](../decisions.md)。

1. 低库存阈值按「消耗速度预测」是否进入当前范围？需要多少天历史流水才可解释？
2. 过期批次是否默认禁止取用（`block`）？食品/药品/清洁用品是否需要分类默认值？
3. 批次是否强制「批次号 + 有效期」唯一？散装/自灌装物品没有批号时如何表达？
4. 家庭商品与第三方缓存同名冲突时是否自动推荐合并（相似度阈值）？
5. CSV 导入列契约是否版本化（表头映射配置）？多语言表头如何处理？
6. 第三方 provider 组合与授权尚未确认；是否需要 provider 之外的「人工补录」队列？
7. 盘点差异是否生成「损耗」报表？是否按成员统计取用流水？
8. 家庭注销/导出时流水与批次是否全量导出？负缓存是否清理？
9. 低库存与到期提醒的静音策略跨设备是否同步（按用户还是按家庭）？

## 11. 交叉引用

- 需求前提：[requirements-analysis.md](../requirements-analysis.md)；B/S 职责边界：[browser-server-architecture.md](../browser-server-architecture.md)；三端 Core 与壳层：[platform-architecture.md](../platform-architecture.md)
- 实现契约：[生成字典](./schema.generated.md)（表组索引见[数据与接口契约](../implementation/data-and-api.md) §4.3/§4.5）、[后端实现](../implementation/backend.md) §6；交互契约：[04-interaction-spec.md §2.13/§2.14](../../design/04-interaction-spec.md)
- 持久化：[persistence.md](./persistence.md)；实体与不变量：[domain-model.md](./domain-model.md)；API：[api.md](./api.md)
- 容量与摆放：[placement-and-capacity.md](./placement-and-capacity.md)；提醒调度：[jobs-and-events.md](./jobs-and-events.md)；可观测：[observability-and-ops.md](./observability-and-ops.md)
- 失败模式：[edge-cases-and-failures.md](./edge-cases-and-failures.md)；测试：[testing-and-quality.md](./testing-and-quality.md)
