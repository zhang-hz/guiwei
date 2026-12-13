# Interface: HomeInventoryPort

首页库存风险端口：由 inventory 模块/组合根实现（与 notify/admin 共用同一只读口径）。

## Remarks

计数来自共享 `stockState` + 家庭设置（`inventory.lowRatio`/`expiringWarnDays` + 家庭时区），
首页不直接读库存/批次表，跨模块只经该端口（BIM-4）；未注入时保持 0 占位。

## Methods

### counts()

```ts
counts(familyId: string): Promise<{
  expiring: number;
  lowStock: number;
}>;
```

读取家庭库存风险计数。

#### Parameters

##### familyId

`string`

家庭 id。

#### Returns

`Promise`\<\{
  `expiring`: `number`;
  `lowStock`: `number`;
\}\>

低库存与临期物品数（口径由实现方保证与共享派生一致）。
