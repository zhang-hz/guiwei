# Interface: ThumbnailWritePort

家庭事务写入端口：生产实现包装 `JobHandlerContext.withFamilyTransaction`。

## Methods

### run()

```ts
run<T>(work: (tx: SqlExecutor & {
  scope: FamilyScope;
}) => Promise<T>): Promise<T>;
```

在家庭作用域短事务内执行写操作。

#### Type Parameters

##### T

`T`

返回值。

#### Parameters

##### work

(`tx`: [`SqlExecutor`](SqlExecutor.md) & \{
  `scope`: [`FamilyScope`](FamilyScope.md);
\}) => `Promise`\<`T`\>

事务体；`tx.scope` 提供家庭/操作者快照。

#### Returns

`Promise`\<`T`\>

事务提交后的返回值。
