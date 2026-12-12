# Function: sameModelMetadata()

```ts
function sameModelMetadata(model: ModelRow, metadata: {
  category: string | null;
  coverAssetDigest: string | null;
  description: string | null;
  name: string;
  tags: string[];
}): boolean;
```

判断模型公开元数据与发行物是否一致（no-op 判定）。

## Parameters

### model

[`ModelRow`](../interfaces/ModelRow.md)

目标模型行。

### metadata

发行物元数据。

#### category

`string` \| `null` = `...`

分类。

#### coverAssetDigest

`string` \| `null` = `...`

封面资产摘要；为空时目录使用当前 revision hero。

#### description

`string` \| `null` = `...`

简介。

#### name

`string` = `...`

展示名（1–80 字符）。

#### tags

`string`[] = `...`

标签（≤20 个）。

## Returns

`boolean`

一致返回 true。
