# Interface: SingleRenderResult

单件渲染结果（路由拼响应头/文件名）。

## Properties

### bytes

```ts
readonly bytes: Buffer;
```

输出字节。

***

### code

```ts
readonly code: string;
```

码串。

***

### contentType

```ts
readonly contentType: "image/png" | "application/pdf";
```

MIME。

***

### heightDots

```ts
readonly heightDots: number;
```

输出高（dots）。

***

### heightMm

```ts
readonly heightMm: number;
```

模板高（mm，1 位小数）。

***

### renderKey

```ts
readonly renderKey: string;
```

渲染键（64 hex）。

***

### variant

```ts
readonly variant: "png_1x" | "png_2x" | "label_pdf" | "batch_pdf";
```

输出变体。

***

### widthDots

```ts
readonly widthDots: number;
```

输出宽（dots）。

***

### widthMm

```ts
readonly widthMm: number;
```

模板宽（mm，1 位小数；文件名/头用）。
