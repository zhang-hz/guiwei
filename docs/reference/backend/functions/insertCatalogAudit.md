# Function: insertCatalogAudit()

```ts
function insertCatalogAudit(executor: SqlExecutor, input: {
  action: string;
  actorUserId: string | null;
  entityId: string;
  familyId: string | null;
  requestId: string | null;
  summary: Readonly<Record<string, unknown>>;
}): Promise<void>;
```

商品目录审计记录。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### input

#### action

`string`

#### actorUserId

`string` \| `null`

#### entityId

`string`

#### familyId

`string` \| `null`

#### requestId

`string` \| `null`

#### summary

`Readonly`\<`Record`\<`string`, `unknown`\>\>

## Returns

`Promise`\<`void`\>
