# Interface: LabelGlyphCheckerPort

字段校验端口：渲染实现可提供字体覆盖预检（无渲染时由布局实现注入）。

预检按标签 CJK 静态子集判定；短码 ASCII 也由该子集覆盖，不回退 mono 或系统字体。

## Methods

### missingGlyphs()

```ts
missingGlyphs(text: string): readonly string[];
```

检查文本是否全部被标签 CJK 静态子集覆盖。

#### Parameters

##### text

`string`

待检查文本。

#### Returns

readonly `string`[]

缺失字符列表（空数组=全覆盖）；不回退 mono 或系统字体。
