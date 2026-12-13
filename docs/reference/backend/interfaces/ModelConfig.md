# Interface: ModelConfig

模型与渲染配置分组。

## Properties

### generationEnabled

```ts
readonly generationEnabled: boolean;
```

家庭模型生成总开关。

***

### libraryMode

```ts
readonly libraryMode: ClayLibraryMode;
```

系统模型库模式（`CLAY_LIBRARY_MODE`）。

***

### maxDocumentBytes

```ts
readonly maxDocumentBytes: number;
```

单个 ModelDocument 体积上限（字节）。

***

### maxTriangles

```ts
readonly maxTriangles: number;
```

单模型面数预算。

***

### workerConcurrency

```ts
readonly workerConcurrency: number;
```

模型派生 Worker 并发上限（≤2，首版固定 1）。
