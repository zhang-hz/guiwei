# Interface: LabelCacheEntry

缓存条目（响应头所需元数据与字节一起缓存，保证命中/未命中元数据一致）。

## Properties

### bytes

```ts
readonly bytes: Buffer;
```

输出字节（PNG/PDF）。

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

### warnings

```ts
readonly warnings: readonly LabelRenderWarning[];
```

不阻断警告。

***

### widthDots

```ts
readonly widthDots: number;
```

输出宽（logs dots）。
