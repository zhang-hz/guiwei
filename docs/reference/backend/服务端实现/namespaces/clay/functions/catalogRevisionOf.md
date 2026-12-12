# Function: catalogRevisionOf()

```ts
function catalogRevisionOf(revision: Pick<ModelRevisionRow, "content_digest" | "runtime_profile" | "assets" | "measurements">): {
  contentDigest: string;
  measurements: Record<string, unknown>;
  previewUrls: string[];
  runtimeProfile: string;
};
```

组装目录项当前 revision 投影。

## Parameters

### revision

`Pick`\<[`ModelRevisionRow`](../interfaces/ModelRevisionRow.md), `"content_digest"` \| `"runtime_profile"` \| `"assets"` \| `"measurements"`\>

当前 revision 行。

## Returns

目录项 revision 投影。

### contentDigest

```ts
contentDigest: string = ModelAssetDigest;
```

revision 内容身份。

### measurements

```ts
measurements: Record<string, unknown> = ModelMeasurements;
```

编译测量摘要。

### previewUrls

```ts
previewUrls: string[];
```

预览图内容地址，按 hero/front/right/back/left 顺序；缺失视图省略。

### runtimeProfile

```ts
runtimeProfile: string;
```

内容所属 RuntimeProfile。
