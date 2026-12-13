# Interface: InventoryRiskReaderOptions

风险读模型选项。

## Properties

### db

```ts
readonly db: Queryable;
```

数据库/UoW（只读；item_inventory/item_lots）。

***

### items

```ts
readonly items: ItemExpiryPort;
```

物品级到期日端口（items 模块提供）。

***

### settings?

```ts
readonly settings?: InventorySettingsReader;
```

家庭设置端口（items 模块提供）；省略时用共享默认 25%/30 天 + UTC 日期。

***

### today?

```ts
readonly today?: (familyId: string, settings: {
  expiringWarnDays: number;
  lowRatio: number;
  timezone?: string | null;
}) => string;
```

「今天」覆盖（测试用）；缺省按家庭时区计算。

#### Parameters

##### familyId

`string`

##### settings

###### expiringWarnDays

`number`

###### lowRatio

`number`

###### timezone?

`string` \| `null`

#### Returns

`string`
