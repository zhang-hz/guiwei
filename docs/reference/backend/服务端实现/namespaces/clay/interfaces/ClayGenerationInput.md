# Interface: ClayGenerationInput

生成输入（提交层；路由把 HTTP body 转成该结构）。

## Properties

### actorUserId

```ts
readonly actorUserId: string;
```

操作者用户 id。

***

### baseRevision?

```ts
readonly baseRevision?: number;
```

基线 revision（instruction/source 必填）。

***

### category?

```ts
readonly category?: string;
```

分类（create 必填）。

***

### color?

```ts
readonly color?: string;
```

编译主色（缺省模型默认色/`#D8C7B2`）。

***

### description?

```ts
readonly description?: string | null;
```

描述（可空）。

***

### dimsCm?

```ts
readonly dimsCm?: readonly [number, number, number];
```

目标尺寸 cm（缺省 `[20,20,20]`）。

***

### entryId?

```ts
readonly entryId?: string;
```

条目 id（修订模式用于审计/透出；create 模式忽略）。

***

### familyId

```ts
readonly familyId: string;
```

家庭 id。

***

### instruction?

```ts
readonly instruction?: string;
```

自然语言修订要求（instruction 必填）。

***

### memberId

```ts
readonly memberId: string;
```

操作者成员关系 id（可用性校验）。

***

### mode

```ts
readonly mode: ClayGenerationMode;
```

模式。

***

### modelId?

```ts
readonly modelId?: string;
```

修订/源码模式的目标模型 id（create 模式忽略）。

***

### name?

```ts
readonly name?: string;
```

名称（create 必填）。

***

### referenceFileIds?

```ts
readonly referenceFileIds?: readonly string[];
```

参考照片文件 id（≤4）。

***

### requestId?

```ts
readonly requestId?: string | null;
```

请求 id（审计）。

***

### seed?

```ts
readonly seed?: number;
```

确定性 seed（缺省 1）。

***

### shapeHints?

```ts
readonly shapeHints?: readonly string[];
```

形状提示（公开 API 字段 `baseShapeHints`，语义=shapeId）。

***

### source?

```ts
readonly source?: string;
```

完整 Clay 源码（source 必填；≤48KB）。
