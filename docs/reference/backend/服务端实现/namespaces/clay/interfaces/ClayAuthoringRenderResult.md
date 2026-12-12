# Interface: ClayAuthoringRenderResult

渲染结果。

## Properties

### derivativeKey?

```ts
readonly derivativeKey?: string;
```

派生键。

***

### fallbackReason?

```ts
readonly fallbackReason?: string;
```

服务端兜底原因（renderedBy=server 时；诊断）。

***

### images

```ts
readonly images: readonly ClayRenderImage[];
```

图片列表（顺序与请求一致）。

***

### renderedBy?

```ts
readonly renderedBy?: "client" | "server";
```

实际渲染来源（客户端优先/服务端兜底；审计与评价/保存口径）。

***

### renderMs?

```ts
readonly renderMs?: number;
```

渲染耗时（毫秒）。

***

### versions?

```ts
readonly versions?: {
  irVersion?: number;
  kitVersion?: string;
  presetVersion?: string;
  rendererVersion?: string;
  viewSetVersion?: string;
};
```

渲染器版本信息。

#### irVersion?

```ts
readonly irVersion?: number;
```

#### kitVersion?

```ts
readonly kitVersion?: string;
```

#### presetVersion?

```ts
readonly presetVersion?: string;
```

#### rendererVersion?

```ts
readonly rendererVersion?: string;
```

#### viewSetVersion?

```ts
readonly viewSetVersion?: string;
```
