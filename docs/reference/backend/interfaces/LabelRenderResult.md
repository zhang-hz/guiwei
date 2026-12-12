# Interface: LabelRenderResult

渲染结果：字节 + 响应头所需元数据。

## Properties

### bytes

```ts
readonly bytes: Buffer;
```

输出字节（PNG 或 PDF）。

***

### contentType

```ts
readonly contentType: "image/png" | "application/pdf";
```

实际 MIME（`image/png` / `application/pdf`）。

***

### heightDots

```ts
readonly heightDots: number;
```

输出高（dots）。

***

### warnings

```ts
readonly warnings: readonly LabelRenderWarning[];
```

不阻断警告（截断/隐藏/字号/家庭名可见；由布局实现判定）。

***

### widthDots

```ts
readonly widthDots: number;
```

输出宽（dots；PNG 为像素宽、PDF 为页面 dots 宽）。
