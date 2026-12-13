# Interface: MediaJobPort

`media.thumbnail` 任务入队端口（由组合根注入 jobs 基础设施）。

## Methods

### enqueueThumbnail()

```ts
enqueueThumbnail(tx: SqlExecutor & {
  scope: FamilyScope | null;
}, input: {
  familyId: string;
  fileId: string;
}): Promise<string>;
```

同事务入队缩略图任务（幂等键 `media.thumbnail:<fileId>`）。

#### Parameters

##### tx

[`SqlExecutor`](SqlExecutor.md) & \{
  `scope`: [`FamilyScope`](FamilyScope.md) \| `null`;
\}

当前事务执行器（家庭事务或系统事务，由调用方决定）。

##### input

文件 ID 与家庭 ID。

###### familyId

`string`

###### fileId

`string`

#### Returns

`Promise`\<`string`\>

任务 ID（重复入队返回既有活跃任务 ID）。
