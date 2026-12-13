# Function: createFamilyInventorySettingsReader()

```ts
function createFamilyInventorySettingsReader(options: {
  db: Queryable;
}): FamilyInventorySettingsReader;
```

创建家庭库存设置读取器（`families.settings.inventory` + `timezone`，缺省 25%/30 天）。

## Parameters

### options

数据库只读执行器（`uow.pool`）。

#### db

`Queryable`

## Returns

[`FamilyInventorySettingsReader`](../interfaces/FamilyInventorySettingsReader.md)

设置端口。
