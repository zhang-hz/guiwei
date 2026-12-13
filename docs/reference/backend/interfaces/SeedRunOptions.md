# Interface: SeedRunOptions

种子运行选项。

## Properties

### embeddingEnabled?

```ts
readonly embeddingEnabled?: boolean;
```

是否启用 embedding 条件迁移（与迁移状态校验保持一致）。

***

### level

```ts
readonly level: "empty" | "minimal" | "demo" | "edge" | "stress";
```

目标档位。

***

### onProgress?

```ts
readonly onProgress?: (message: string) => void;
```

进度输出（CLI 注入；缺省静默）。

#### Parameters

##### message

`string`

#### Returns

`void`
