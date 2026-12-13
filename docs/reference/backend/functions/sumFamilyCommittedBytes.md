# Function: sumFamilyCommittedBytes()

```ts
function sumFamilyCommittedBytes(executor: SqlExecutor, familyId: string): Promise<number>;
```

统计家庭已提交文件占用字节（配额）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### familyId

`string`

## Returns

`Promise`\<`number`\>
