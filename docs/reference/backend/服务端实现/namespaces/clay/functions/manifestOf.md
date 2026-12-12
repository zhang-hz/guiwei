# Function: manifestOf()

```ts
function manifestOf(
   revision: ModelRevisionRow, 
   published: boolean, 
   includeReview: boolean
): {
  contentDigest: string;
  evidence: {
     assetDigests: string[];
     evaluation: Record<string, unknown>;
  };
  ir: {
     assetDigest: string;
     contentUrl: string;
     mime: string;
     sizeBytes: number;
  };
  measurements: Record<string, unknown>;
  modelId: string;
  previews: {
     assetDigest: string;
     contentUrl: string;
     view: "hero" | "front" | "right" | "back" | "left";
  }[];
  published: boolean;
  review?: {
     note: string | null;
     reviewedAt: string | null;
     reviewedBy: string | null;
     status: "approved" | "rejected" | "pending";
  };
  runtimeProfile: string;
  versionVector: Record<string, unknown>;
};
```

组装 revision manifest。

## Parameters

### revision

[`ModelRevisionRow`](../interfaces/ModelRevisionRow.md)

revision 行。

### published

`boolean`

是否为当前发布指针。

### includeReview

`boolean`

是否包含审核当前状态（仅管理者）。

## Returns

manifest DTO。

### contentDigest

```ts
contentDigest: string = ModelAssetDigest;
```

revision 内容身份。

### evidence

```ts
evidence: {
  assetDigests: string[];
  evaluation: Record<string, unknown>;
};
```

评价证据资产引用与评价摘要。

#### evidence.assetDigests

```ts
assetDigests: string[];
```

证据资产摘要集合。

#### evidence.evaluation

```ts
evaluation: Record<string, unknown> = ModelEvaluationSummary;
```

评价证据摘要。

### ir

```ts
ir: {
  assetDigest: string;
  contentUrl: string;
  mime: string;
  sizeBytes: number;
};
```

运行 IR 摘要与内容地址。

#### ir.assetDigest

```ts
assetDigest: string = ModelAssetDigest;
```

内容寻址摘要。

#### ir.contentUrl

```ts
contentUrl: string;
```

内容地址。

#### ir.mime

```ts
mime: string;
```

媒体类型。

#### ir.sizeBytes

```ts
sizeBytes: number;
```

字节数。

### measurements

```ts
measurements: Record<string, unknown> = ModelMeasurements;
```

编译测量摘要。

### modelId

```ts
modelId: string = Id;
```

所属模型 id。

### previews

```ts
previews: {
  assetDigest: string;
  contentUrl: string;
  view: "hero" | "front" | "right" | "back" | "left";
}[];
```

预览资产清单。

### published

```ts
published: boolean;
```

该 revision 是否为当前发布指针。

### review?

```ts
review?: {
  note: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  status: "approved" | "rejected" | "pending";
};
```

审核当前状态；仅管理者可见。

#### review.note

```ts
note: string | null;
```

审核备注。

#### review.reviewedAt

```ts
reviewedAt: string | null;
```

最近审核时间。

#### review.reviewedBy

```ts
reviewedBy: string | null;
```

最近审核执行者。

#### review.status

```ts
status: "approved" | "rejected" | "pending" = ModelReviewStatus;
```

当前审核状态。

### runtimeProfile

```ts
runtimeProfile: string;
```

内容所属 RuntimeProfile。

### versionVector

```ts
versionVector: Record<string, unknown> = ModelVersionVector;
```

版本向量。
