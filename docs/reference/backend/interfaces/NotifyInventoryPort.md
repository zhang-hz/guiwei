# Interface: NotifyInventoryPort

扫描端口：库存风险计数（inventory 模块的 `InventoryRiskReader` 适配；未就绪时省略）。

## Remarks

阈值/窗口只来自 `families.settings.inventory` 与 `item_inventory.low_threshold`，
并经共享 `stockState`/`deriveItemExpiry` 派生；notify 模块不复制口径。
端口未注入时扫描只产生 `inbox` 提醒（显式计数 skipped，不伪造库存数据）。
`expiring` 口径与 inventory 读模型一致：临期含已过期。

## Methods

### counts()

```ts
counts(familyId: string): Promise<{
  expired: number;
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
  `expired`: `number`;
  `expiring`: `number`;
  `lowStock`: `number`;
\}\>

低库存/临期（含过期）/过期物品数。
