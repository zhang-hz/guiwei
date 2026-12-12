# Interface: PngInfo

PNG 元数据解析结果（验收断言用）。

## Properties

### bitDepth

```ts
readonly bitDepth: number;
```

位深。

***

### bytes

```ts
readonly bytes: number;
```

字节数。

***

### chunks

```ts
readonly chunks: readonly string[];
```

块类型序列（断言无 tEXt/tIME 等非确定性块）。

***

### colorType

```ts
readonly colorType: number;
```

颜色类型（0=灰度，2=RGB）。

***

### hasAlpha

```ts
readonly hasAlpha: boolean;
```

是否含 alpha 通道。

***

### height

```ts
readonly height: number;
```

高（px）。

***

### pixelsPerMeter

```ts
readonly pixelsPerMeter: number | null;
```

pHYs（px/m）；缺失为 null。

***

### pixelsPerMeterUnit

```ts
readonly pixelsPerMeterUnit: number | null;
```

pHYs 单位（1=meter）。

***

### sha256

```ts
readonly sha256: string;
```

SHA-256。

***

### width

```ts
readonly width: number;
```

宽（px）。
