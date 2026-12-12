# Interface: ClientUploadPlan

上传校验通过后的落盘计划（begin 阶段返回）。

## Properties

### assets

```ts
readonly assets: readonly ClientUploadAssetPlan[];
```

***

### receipt

```ts
readonly receipt: {
  images: {
     height: number;
     length: number;
     mime: "image/webp";
     offset: number;
     sha256: string;
     view: "hero" | "front" | "right" | "back" | "left" | "thumb";
     width: number;
  }[];
  irHash: string;
  leaseToken: string;
  purpose: "model_render" | "authoring_preview";
  rendererVersion: string;
  renderKey: string | null;
  renderMs?: number;
  taskId: string;
  viewSetVersion: string;
};
```

#### images

```ts
images: {
  height: number;
  length: number;
  mime: "image/webp";
  offset: number;
  sha256: string;
  view: "hero" | "front" | "right" | "back" | "left" | "thumb";
  width: number;
}[];
```

#### irHash

```ts
irHash: string = Sha256Hex;
```

#### leaseToken

```ts
leaseToken: string;
```

#### purpose

```ts
purpose: "model_render" | "authoring_preview" = ClayRenderClientPurpose;
```

#### rendererVersion

```ts
rendererVersion: string;
```

#### renderKey

```ts
renderKey: string | null;
```

#### renderMs?

```ts
renderMs?: number;
```

客户端渲染+编码耗时（毫秒；审计/指标，不参与内容哈希）。

#### taskId

```ts
taskId: string = Uuid;
```

#### viewSetVersion

```ts
viewSetVersion: string;
```

***

### task

```ts
readonly task: ClayRenderTaskRow;
```
