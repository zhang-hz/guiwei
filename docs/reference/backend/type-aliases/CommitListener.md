# Type Alias: CommitListener

```ts
type CommitListener = () => Promise<void> | void;
```

提交成功后执行的进程内副作用（指标、缓存失效）；不得用于任务投递（任务与业务同事务写 `jobs`）。

## Returns

`Promise`\<`void`\> \| `void`
