# Interface: ClayCreateRevisionResult

创建 revision 结果。

## Properties

### duplicated

```ts
readonly duplicated: boolean;
```

是否因 `revisionHash` 重复而命中既有行（未写新行）。

***

### revision

```ts
readonly revision: ClayRevisionRow;
```

新建或命中的 revision 行。
