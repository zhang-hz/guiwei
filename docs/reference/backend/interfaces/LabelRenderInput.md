# Interface: LabelRenderInput

渲染输入：模板 spec（含 media 但实现不得让 media 影响字节）+ 字段快照 + 码载荷。

## Properties

### fields

```ts
readonly fields: {
  displayWidths: {
     footer: number;
     location: number;
     meta: number;
     name: number;
  };
  footer: string | null;
  location: string | null;
  meta: string | null;
  name: string;
  shortCode: string;
};
```

字段快照（服务端唯一生成，含短码与显示宽度）。

#### displayWidths

```ts
displayWidths: {
  footer: number;
  location: number;
  meta: number;
  name: number;
};
```

各槽位实际显示宽度（显示列数），供容量与警告判定。

##### displayWidths.footer

```ts
footer: number;
```

footer 显示列数。

##### displayWidths.location

```ts
location: number;
```

位置显示列数。

##### displayWidths.meta

```ts
meta: number;
```

meta 显示列数。

##### displayWidths.name

```ts
name: number;
```

名称显示列数。

#### footer

```ts
footer: string | null;
```

footer 静态文本（关闭/空时为 null）。

#### location

```ts
location: string | null;
```

位置槽位文本（房间·柜体·格位/收纳盒；片段以无空格 `·` 连接，按模板截断且最多 2 行；可空）。
历史快照的 ` · ` 与 `·` 在「内容有更新」判定中等价。

#### meta

```ts
meta: string | null;
```

meta 文本（container=颜色名；item=家庭名；关闭时为 null）。

#### name

```ts
name: string;
```

名称（已按显示宽度截断）。

#### shortCode

```ts
shortCode: string;
```

17 字符短码（底部通栏，必须完整）。

***

### payload

```ts
readonly payload: string;
```

二维码载荷（`https://{origin}/s/{CODE}`，`url-v1` 唯一 profile）。

***

### spec

```ts
readonly spec: {
  dpi: 203;
  fields: {
     footer: {
        enabled: boolean;
        sizePt: number;
        text: string;
     };
     location: {
        align: "left" | "center";
        enabled: boolean;
        maxLines: number;
        sizePt: number;
     };
     meta: {
        enabled: boolean;
        sizePt: number;
     };
     name: {
        align: "left" | "center";
        enabled: true;
        maxLines: number;
        sizePt: number;
     };
     separator: boolean;
  };
  format: 1;
  kind: "item" | "container";
  layout: "minimal" | "standard";
  media: {
     calibratedAt: string | null;
     material: "thermal" | "synthetic";
     note: string;
     offsetDots: {
        x: number;
        y: number;
     };
     paper: "gap" | "continuous";
     presetId:   | "custom"
        | "media-40x30-gap"
        | "media-45x30-gap"
        | "media-48x30-gap"
        | "media-48x40-gap"
        | "media-30x40-gap";
     print: {
        heightCorrectionPermille: number;
        heightMm: number;
        widthCorrectionPermille: number;
        widthMm: number;
     };
  };
  size: {
     heightDots: number;
     widthDots: number;
  };
};
```

模板 spec（规范化后，整数 dots；`media` 不参与像素与 renderKey）。

#### dpi

```ts
dpi: 203;
```

固定 203dpi。

#### fields

```ts
fields: {
  footer: {
     enabled: boolean;
     sizePt: number;
     text: string;
  };
  location: {
     align: "left" | "center";
     enabled: boolean;
     maxLines: number;
     sizePt: number;
  };
  meta: {
     enabled: boolean;
     sizePt: number;
  };
  name: {
     align: "left" | "center";
     enabled: true;
     maxLines: number;
     sizePt: number;
  };
  separator: boolean;
} = LabelFields;
```

槽位配置。

##### fields.footer

```ts
footer: {
  enabled: boolean;
  sizePt: number;
  text: string;
};
```

footer 静态文本。

##### fields.footer.enabled

```ts
enabled: boolean;
```

是否启用。

##### fields.footer.sizePt

```ts
sizePt: number;
```

字号（pt）：5–6，默认 5.5。

##### fields.footer.text

```ts
text: string;
```

静态文本（≤24 显示列，空串表示不显示）。

##### fields.location

```ts
location: {
  align: "left" | "center";
  enabled: boolean;
  maxLines: number;
  sizePt: number;
};
```

位置（默认开）。

##### fields.location.align

```ts
align: "left" | "center";
```

对齐。

##### fields.location.enabled

```ts
enabled: boolean;
```

是否启用（默认开）。

##### fields.location.maxLines

```ts
maxLines: number;
```

最大行数：1–2，默认 2。

##### fields.location.sizePt

```ts
sizePt: number;
```

字号（pt）：5–8，字段缺省 6；系统 40×30 模板为 6.5。

##### fields.meta

```ts
meta: {
  enabled: boolean;
  sizePt: number;
};
```

meta（container=颜色名、item=家庭名；字段缺省关闭，系统 container 模板开启）。

##### fields.meta.enabled

```ts
enabled: boolean;
```

是否启用。

##### fields.meta.sizePt

```ts
sizePt: number;
```

字号（pt）：5–6，默认 5.5。

##### fields.name

```ts
name: {
  align: "left" | "center";
  enabled: true;
  maxLines: number;
  sizePt: number;
};
```

名称（必开）。

##### fields.name.align

```ts
align: "left" | "center";
```

对齐。

##### fields.name.enabled

```ts
enabled: true;
```

固定开启；名称是标签主信息。

##### fields.name.maxLines

```ts
maxLines: number;
```

最大行数：1–4，默认 3。

##### fields.name.sizePt

```ts
sizePt: number;
```

字号（pt）：6–9，字段缺省 7；系统 40×30 模板为 8。

##### fields.separator

```ts
separator: boolean;
```

分隔线（minimal 下必须关闭）。

#### format

```ts
format: 1;
```

spec 格式版本，固定 1。

#### kind

```ts
kind: "item" | "container" = LabelTemplateKind;
```

模板种类（与实体类型一致，创建后不可改）。

#### layout

```ts
layout: "minimal" | "standard" = LabelLayout;
```

版式：standard / minimal。

#### media

```ts
media: {
  calibratedAt: string | null;
  material: "thermal" | "synthetic";
  note: string;
  offsetDots: {
     x: number;
     y: number;
  };
  paper: "gap" | "continuous";
  presetId:   | "custom"
     | "media-40x30-gap"
     | "media-45x30-gap"
     | "media-48x30-gap"
     | "media-48x40-gap"
     | "media-30x40-gap";
  print: {
     heightCorrectionPermille: number;
     heightMm: number;
     widthCorrectionPermille: number;
     widthMm: number;
  };
} = LabelMediaProfile;
```

介质档案（内嵌，无新表）。

##### media.calibratedAt

```ts
calibratedAt: string | null;
```

最近校准时间（ISO-8601 UTC，可空）。

##### media.material

```ts
material: "thermal" | "synthetic";
```

材质：热敏 / 合成（只影响提示）。

##### media.note

```ts
note: string;
```

校准备注（≤120 字符，可空串）。

##### media.offsetDots

```ts
offsetDots: {
  x: number;
  y: number;
};
```

走纸偏移记录（dots，-24..24）；不参与渲染与 renderKey。

##### media.offsetDots.x

```ts
x: number;
```

##### media.offsetDots.y

```ts
y: number;
```

##### media.paper

```ts
paper: "gap" | "continuous";
```

纸张形态：缝标 / 连续纸。

##### media.presetId

```ts
presetId: 
  | "custom"
  | "media-40x30-gap"
  | "media-45x30-gap"
  | "media-48x30-gap"
  | "media-48x40-gap"
  | "media-30x40-gap";
```

介质预设 id；`custom` 表示自定义纸张。

##### media.print

```ts
print: {
  heightCorrectionPermille: number;
  heightMm: number;
  widthCorrectionPermille: number;
  widthMm: number;
} = LabelMediaPrint;
```

打印指引数值与校准修正。

##### media.print.heightCorrectionPermille

```ts
heightCorrectionPermille: number;
```

高度修正（千分比）：-100..100。

##### media.print.heightMm

```ts
heightMm: number;
```

指引中在汉码 App 输入的标签高（mm，1 位小数；范围见 LABEL\_PRINT\_GUIDE\_MM\_LIMITS）。

##### media.print.widthCorrectionPermille

```ts
widthCorrectionPermille: number;
```

宽度修正（千分比）：-100..100（±10%），来自首张测量协议，最多修正 2 次。

##### media.print.widthMm

```ts
widthMm: number;
```

指引中在汉码 App 输入的标签宽（mm，= 标称 mm × 校准修正，1 位小数；范围见 LABEL\_PRINT\_GUIDE\_MM\_LIMITS）。

#### size

```ts
size: {
  heightDots: number;
  widthDots: number;
};
```

画布尺寸（整数 dots）：宽 212–384、高 240–800；layout 下限由服务端校验。

##### size.heightDots

```ts
heightDots: number;
```

高（dots）。

##### size.widthDots

```ts
widthDots: number;
```

宽（dots）。

***

### variant

```ts
readonly variant: "png_1x" | "png_2x" | "label_pdf" | "batch_pdf";
```

输出变体：png_1x / png_2x / label_pdf / batch_pdf（单件渲染只用 png_1x/png_2x/label_pdf）。
