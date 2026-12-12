# Interface: LabelFontContext

标签字体运行时上下文（进程内共享；构造后只读）。

## Properties

### assets

```ts
readonly assets: VerifiedLabelFontAssets;
```

已校验资产。

***

### canvasFamilies

```ts
readonly canvasFamilies: 
  | {
  cjk: string;
  mono: string;
}
  | null;
```

已注册的 canvas 字体族名（未注册时返回 null）。

***

### cjkBytes

```ts
readonly cjkBytes: Buffer;
```

CJK 字体字节（PDF 按文档字符集预子集用；只读）。

***

### cjkFont

```ts
readonly cjkFont: Font;
```

CJK fontkit 字体对象（cmap/度量）。

***

### fontSha256

```ts
readonly fontSha256: string;
```

组合 SHA-256（参与 renderKey）。

***

### monoBytes

```ts
readonly monoBytes: Buffer;
```

mono 字体字节。

***

### monoFont

```ts
readonly monoFont: Font;
```

mono fontkit 字体对象。

## Methods

### baselineOffsetDots()

```ts
baselineOffsetDots(family: "cjk" | "mono", sizePt: number): number;
```

行盒内基线偏移（dots）：baseline = lineTop + lineHeight/2 + 本偏移。

#### Parameters

##### family

`"cjk"` \| `"mono"`

##### sizePt

`number`

#### Returns

`number`

***

### hasGlyph()

```ts
hasGlyph(character: string): boolean;
```

字形覆盖检查（码位级缓存）。

#### Parameters

##### character

`string`

#### Returns

`boolean`

***

### measureText()

```ts
measureText(
   text: string, 
   sizePt: number, 
   family: "cjk" | "mono"
): number;
```

测量文本宽度（dots）。

#### Parameters

##### text

`string`

##### sizePt

`number`

##### family

`"cjk"` \| `"mono"`

#### Returns

`number`

***

### missingGlyphs()

```ts
missingGlyphs(text: string): readonly string[];
```

缺失字符列表（去重、按出现顺序）。

#### Parameters

##### text

`string`

#### Returns

readonly `string`[]
