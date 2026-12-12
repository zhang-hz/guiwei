# Interface: ImageProbe

图片探测结果。

## Properties

### format

```ts
readonly format: "jpeg" | "png" | "webp" | "avif";
```

格式。

***

### height

```ts
readonly height: number;
```

高。

***

### width

```ts
readonly width: number;
```

宽（像素，EXIF 方向纠正前的原始像素尺寸）。
