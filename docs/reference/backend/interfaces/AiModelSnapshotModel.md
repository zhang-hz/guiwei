# Interface: AiModelSnapshotModel

请求内模型索引的源行（已按目录可见性谓词过滤：可见、已发布、当前 RuntimeProfile、资产完整）。

## Properties

### category

```ts
readonly category: string | null;
```

分类（进入快照源但不进入全量索引与工具输出）。

***

### description

```ts
readonly description: string | null;
```

简介（可空）。

***

### modelId

```ts
readonly modelId: string;
```

模型 id。

***

### name

```ts
readonly name: string;
```

展示名。

***

### revisionDigest

```ts
readonly revisionDigest: string;
```

当前发布 revision 内容摘要。

***

### scope

```ts
readonly scope: "family" | "system";
```

作用域；家庭行只可能来自当前家庭。

***

### tags

```ts
readonly tags: readonly string[];
```

标签。
