# Interface: SearchConfig

检索配置分组。

## Properties

### embeddingEnabled

```ts
readonly embeddingEnabled: boolean;
```

语义检索开关；开启才需要 pgvector 与 0011 条件迁移。

***

### embeddingModel

```ts
readonly embeddingModel: string | undefined;
```

向量模型名；切换模型必须整表重建索引。

***

### indexVersion

```ts
readonly indexVersion: number;
```

索引版本；变更触发重建。

***

### synonymVersion

```ts
readonly synonymVersion: string;
```

同义词/词典版本。
