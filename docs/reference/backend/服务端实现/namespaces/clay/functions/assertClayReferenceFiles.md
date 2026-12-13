# Function: assertClayReferenceFiles()

```ts
function assertClayReferenceFiles(
   executor: SqlExecutor, 
   familyId: string | null, 
   fileIds: readonly string[]
): Promise<void>;
```

校验参考文件归属与类型（首版仅照片参考源 `reference_source`）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### familyId

`string` \| `null`

家庭 id；系统作用域为 null。

### fileIds

readonly `string`[]

参考文件 id。

## Returns

`Promise`\<`void`\>

## Remarks

家庭生成只接受本家庭 committed 参考图；系统库生成（`familyId === null`）只接受
系统资产（`files.family_id IS NULL`），不会把家庭图片带进系统内容。两种路径都要求
`kind='reference_source'` 且未删除。

## Throws

不存在/跨家庭/类型不支持。
