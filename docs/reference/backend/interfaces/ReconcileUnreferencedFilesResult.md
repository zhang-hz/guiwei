# Interface: ReconcileUnreferencedFilesResult

对账结果：软删数与因“非终态 Run 资产”而保留的文件数（审计标记）。

## Properties

### deleted

```ts
readonly deleted: number;
```

本次软删的 committed 文件数。

***

### protectedRunAssets

```ts
readonly protectedRunAssets: number;
```

满足删除条件但因属于非终态 Run 资产而保留的文件数。
