# Interface: FamilyInventorySettingsReader

家庭库存设置端口实现。

## Methods

### getSettings()

```ts
getSettings(familyId: string): Promise<{
  expiringWarnDays: number;
  lowRatio: number;
  timezone: string | null;
}>;
```

#### Parameters

##### familyId

`string`

#### Returns

`Promise`\<\{
  `expiringWarnDays`: `number`;
  `lowRatio`: `number`;
  `timezone`: `string` \| `null`;
\}\>
