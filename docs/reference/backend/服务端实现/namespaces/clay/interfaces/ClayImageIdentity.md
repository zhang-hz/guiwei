# Interface: ClayImageIdentity

图像身份（五视图）。

## Properties

### imageIdentityHash

```ts
readonly imageIdentityHash: string;
```

五视图身份摘要（canonical 哈希）。

***

### images

```ts
readonly images: readonly {
  fileId: string;
  height: number;
  sha256: string;
  view: "hero" | "front" | "right" | "back" | "left";
  width: number;
}[];
```

图片按视图的内容身份。

***

### renderedBy?

```ts
readonly renderedBy?: "client" | "server";
```

实际渲染来源（客户端优先/服务端兜底；不参与身份哈希）。

***

### rendererVersion

```ts
readonly rendererVersion: string | null;
```

渲染实现版本。

***

### viewSetVersion

```ts
readonly viewSetVersion: string | null;
```

视图集版本。
