# Interface: MigrationRunOptions

迁移执行选项。

## Properties

### directory?

```ts
readonly directory?: string;
```

迁移目录；测试可指向夹具目录。

***

### embeddingEnabled?

```ts
readonly embeddingEnabled?: boolean;
```

是否启用 embedding 条件迁移（对应 `EMBEDDING_ENABLED`）。

***

### onProgress?

```ts
readonly onProgress?: (message: string) => void;
```

进度输出（CLI/测试注入；缺省静默）。

#### Parameters

##### message

`string`

#### Returns

`void`
