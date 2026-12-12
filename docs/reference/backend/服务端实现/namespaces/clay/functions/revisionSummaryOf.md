# Function: revisionSummaryOf()

```ts
function revisionSummaryOf(revision: ModelRevisionRow, published: boolean): {
  contentDigest: string;
  createdAt: string;
  published: boolean;
  reviewNote: string | null;
  reviewStatus: "approved" | "rejected" | "pending";
  runtimeProfile: string;
};
```

组装工作台 revision 列表项。

## Parameters

### revision

[`ModelRevisionRow`](../interfaces/ModelRevisionRow.md)

revision 行。

### published

`boolean`

是否为当前发布指针。

## Returns

revision 摘要 DTO。

### contentDigest

```ts
contentDigest: string = ModelAssetDigest;
```

revision 内容身份。

### createdAt

```ts
createdAt: string = Timestamp;
```

登记时间。

### published

```ts
published: boolean;
```

是否为当前发布指针。

### reviewNote

```ts
reviewNote: string | null;
```

审核备注。

### reviewStatus

```ts
reviewStatus: "approved" | "rejected" | "pending" = ModelReviewStatus;
```

当前审核状态。

### runtimeProfile

```ts
runtimeProfile: string;
```

所属 RuntimeProfile。
