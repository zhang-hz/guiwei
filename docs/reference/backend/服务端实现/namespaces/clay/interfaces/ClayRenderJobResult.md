# Interface: ClayRenderJobResult

渲染任务结果（写入 jobs done 事件摘要）。

## Properties

### assetsUpdated

```ts
readonly assetsUpdated: boolean;
```

revision 资产列是否本次写入。

***

### derivativeKey

```ts
readonly derivativeKey: string;
```

派生资产键。

***

### heroFileId

```ts
readonly heroFileId: string | null;
```

hero 1024 资产（不在 revision 列；供预览/证据复用）。

***

### images

```ts
readonly images: readonly ClayRenderJobImage[];
```

6 张资产。

***

### modelId

```ts
readonly modelId: string;
```

***

### platform

```ts
readonly platform: string;
```

渲染平台（回执）。

***

### previewFileIds

```ts
readonly previewFileIds: readonly string[];
```

revision.preview_file_ids（front/right/back/left 顺序）。

***

### renderedBy?

```ts
readonly renderedBy?: "client" | "server";
```

实际渲染来源（服务端 renderer；客户端任务完成写 client）。

***

### rendererVersion

```ts
readonly rendererVersion: string;
```

渲染器版本（回执）。

***

### renderKey

```ts
readonly renderKey: string;
```

渲染内容键。

***

### renderMs

```ts
readonly renderMs: number;
```

渲染耗时（复用时为 0）。

***

### reused

```ts
readonly reused: boolean;
```

是否复用既有资产（未重新渲染/落盘）。

***

### revision

```ts
readonly revision: number;
```

***

### thumbFileId

```ts
readonly thumbFileId: string;
```

revision.thumb_file_id。

***

### viewSetVersion

```ts
readonly viewSetVersion: string;
```

视图集版本（回执）。
