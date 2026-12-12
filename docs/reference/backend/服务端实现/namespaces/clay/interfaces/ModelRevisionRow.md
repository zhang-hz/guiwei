# Interface: ModelRevisionRow

`model_revisions` 表行。

## Properties

### assets

```ts
readonly assets: readonly ModelRevisionAssetRow[];
```

revision 资产清单（JSON 数组）。

***

### content\_digest

```ts
readonly content_digest: string;
```

revision 内容摘要。

***

### created\_at

```ts
readonly created_at: Date;
```

登记时间。

***

### evaluation

```ts
readonly evaluation: Readonly<Record<string, unknown>>;
```

评价证据摘要（JSON 对象）。

***

### ir\_asset\_digest

```ts
readonly ir_asset_digest: string;
```

运行 IR 资产摘要。

***

### measurements

```ts
readonly measurements: Readonly<Record<string, unknown>>;
```

编译测量摘要（JSON 对象）。

***

### model\_id

```ts
readonly model_id: string;
```

所属模型 id。

***

### registered\_by\_run\_id

```ts
readonly registered_by_run_id: string | null;
```

登记此 revision 的 run；run 清理后为 null。

***

### review\_note

```ts
readonly review_note: string | null;
```

审核备注。

***

### review\_status

```ts
readonly review_status: "approved" | "rejected" | "pending";
```

当前审核状态。

***

### reviewed\_at

```ts
readonly reviewed_at: Date | null;
```

最近审核时间。

***

### reviewed\_by

```ts
readonly reviewed_by: string | null;
```

最近审核执行者。

***

### runtime\_profile

```ts
readonly runtime_profile: string;
```

内容所属 RuntimeProfile。

***

### source\_digest

```ts
readonly source_digest: string | null;
```

创作 Source 规范化摘要；导入环境为 null。

***

### source\_ref

```ts
readonly source_ref: string | null;
```

内容生产链 Source 存储引用；不可重编译时为 null。

***

### version\_vector

```ts
readonly version_vector: Readonly<Record<string, unknown>>;
```

版本向量（JSON 对象）。
