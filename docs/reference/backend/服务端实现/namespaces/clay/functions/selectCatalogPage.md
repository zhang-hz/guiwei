# Function: selectCatalogPage()

```ts
function selectCatalogPage(
   executor: ModelLibrarySqlExecutor, 
   actor: ModelLibraryActor, 
   query: CatalogSqlQuery
): Promise<CatalogRow[]>;
```

查询目录页（`updatedAt DESC, id DESC`；多取一条由调用方判断 hasMore）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### actor

[`ModelLibraryActor`](../interfaces/ModelLibraryActor.md)

执行者（只使用 familyId 做家庭隔离；管理员与普通成员目录口径相同）。

### query

`CatalogSqlQuery`

规范化查询参数。

## Returns

`Promise`\<[`CatalogRow`](../interfaces/CatalogRow.md)[]\>

目录行。
