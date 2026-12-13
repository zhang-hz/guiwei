# Interface: InventorySettingsReader

家庭库存设置端口（items 模块提供）。

## Methods

### getSettings()

```ts
getSettings(familyId: string): Promise<{
  expiringWarnDays: number;
  lowRatio: number;
  timezone?: string | null;
}>;
```

读取家庭库存设置（缺省应返回共享默认 25%/30 天）。

#### Parameters

##### familyId

`string`

#### Returns

`Promise`\<\{
  `expiringWarnDays`: `number`;
  `lowRatio`: `number`;
  `timezone?`: `string` \| `null`;
\}\>
