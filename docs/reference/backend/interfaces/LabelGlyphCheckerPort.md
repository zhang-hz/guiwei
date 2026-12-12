# Interface: LabelGlyphCheckerPort

字段校验端口：渲染实现可提供字体覆盖预检（无渲染时由布局实现注入）。

## Methods

### missingGlyphs()

```ts
missingGlyphs(text: string): readonly string[];
```

检查文本是否全部被字体覆盖。

#### Parameters

##### text

`string`

待检查文本。

#### Returns

readonly `string`[]

缺失字符列表（空数组=全覆盖）。
