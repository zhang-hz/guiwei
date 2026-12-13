# Interface: LabelRendererStats

渲染器诊断统计。

## Properties

### cache

```ts
readonly cache: LabelCacheStats;
```

缓存统计。

***

### cjkFontBytes

```ts
readonly cjkFontBytes: number;
```

字体资产字节数。

***

### fontSha256

```ts
readonly fontSha256: string;
```

字体组合 SHA-256。

***

### monoFontBytes

```ts
readonly monoFontBytes: number;
```

mono 字体字节数。

***

### scheduler

```ts
readonly scheduler: LabelRenderSchedulerStats;
```

执行器统计。

***

### version

```ts
readonly version: string;
```

渲染器版本。
