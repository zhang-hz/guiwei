# Class: TemplateService

模板服务：CRUD + 预览 + 默认解析链。

## Implements

- [`LabelTemplateResolver`](../interfaces/LabelTemplateResolver.md)

## Constructors

### Constructor

```ts
new TemplateService(options: TemplateServiceOptions): TemplateService;
```

#### Parameters

##### options

[`TemplateServiceOptions`](../interfaces/TemplateServiceOptions.md)

事务/端口/渲染/预览 origin/时钟。

#### Returns

`TemplateService`

## Methods

### create()

```ts
create(
   scope: LabelsScope, 
   input: {
  copyFromId?: string;
  kind: "item" | "container";
  name?: string;
  spec?: {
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
}, 
   meta: LabelsMeta
): Promise<{
  createdAt: string;
  familyId: string | null;
  id: string;
  isDefault: boolean;
  kind: "item" | "container";
  name: string;
  spec: {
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
  system: boolean;
  updatedAt: string;
}>;
```

创建家庭模板（复制系统/家庭模板，或直接给 spec）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### input

创建请求。

###### copyFromId?

`string` = `...`

复制来源模板 id（系统/家庭同 kind 模板）。

###### kind

`"item"` \| `"container"` = `LabelTemplateKind`

模板种类（必填，创建后不可改）。

###### name?

`string` = `...`

模板名称（可选；复制时自动生成“副本/N”）。

###### spec?

\{
  `dpi`: `203`;
  `fields`: \{
     `footer`: \{
        `enabled`: `boolean`;
        `sizePt`: `number`;
        `text`: `string`;
     \};
     `location`: \{
        `align`: `"left"` \| `"center"`;
        `enabled`: `boolean`;
        `maxLines`: `number`;
        `sizePt`: `number`;
     \};
     `meta`: \{
        `enabled`: `boolean`;
        `sizePt`: `number`;
     \};
     `name`: \{
        `align`: `"left"` \| `"center"`;
        `enabled`: `true`;
        `maxLines`: `number`;
        `sizePt`: `number`;
     \};
     `separator`: `boolean`;
  \};
  `format`: `1`;
  `kind`: `"item"` \| `"container"`;
  `layout`: `"minimal"` \| `"standard"`;
  `media`: \{
     `calibratedAt`: `string` \| `null`;
     `material`: `"thermal"` \| `"synthetic"`;
     `note`: `string`;
     `offsetDots`: \{
        `x`: `number`;
        `y`: `number`;
     \};
     `paper`: `"gap"` \| `"continuous"`;
     `presetId`:   \| `"custom"`
        \| `"media-40x30-gap"`
        \| `"media-45x30-gap"`
        \| `"media-48x30-gap"`
        \| `"media-48x40-gap"`
        \| `"media-30x40-gap"`;
     `print`: \{
        `heightCorrectionPermille`: `number`;
        `heightMm`: `number`;
        `widthCorrectionPermille`: `number`;
        `widthMm`: `number`;
     \};
  \};
  `size`: \{
     `heightDots`: `number`;
     `widthDots`: `number`;
  \};
\} = `...`

完整 spec（与 copyFromId 二选一）。

###### spec.dpi

`203` = `...`

固定 203dpi。

###### spec.fields

\{
  `footer`: \{
     `enabled`: `boolean`;
     `sizePt`: `number`;
     `text`: `string`;
  \};
  `location`: \{
     `align`: `"left"` \| `"center"`;
     `enabled`: `boolean`;
     `maxLines`: `number`;
     `sizePt`: `number`;
  \};
  `meta`: \{
     `enabled`: `boolean`;
     `sizePt`: `number`;
  \};
  `name`: \{
     `align`: `"left"` \| `"center"`;
     `enabled`: `true`;
     `maxLines`: `number`;
     `sizePt`: `number`;
  \};
  `separator`: `boolean`;
\} = `LabelFields`

槽位配置。

###### spec.fields.footer

\{
  `enabled`: `boolean`;
  `sizePt`: `number`;
  `text`: `string`;
\} = `...`

footer 静态文本。

###### spec.fields.footer.enabled

`boolean` = `...`

是否启用。

###### spec.fields.footer.sizePt

`number` = `...`

字号（pt）：5–6，默认 5.5。

###### spec.fields.footer.text

`string` = `...`

静态文本（≤24 显示列，空串表示不显示）。

###### spec.fields.location

\{
  `align`: `"left"` \| `"center"`;
  `enabled`: `boolean`;
  `maxLines`: `number`;
  `sizePt`: `number`;
\} = `...`

位置（默认开）。

###### spec.fields.location.align

`"left"` \| `"center"` = `...`

对齐。

###### spec.fields.location.enabled

`boolean` = `...`

是否启用（默认开）。

###### spec.fields.location.maxLines

`number` = `...`

最大行数：1–2，默认 2。

###### spec.fields.location.sizePt

`number` = `...`

字号（pt）：5–8，字段缺省 6；系统 40×30 模板为 6.5。

###### spec.fields.meta

\{
  `enabled`: `boolean`;
  `sizePt`: `number`;
\} = `...`

meta（container=颜色名、item=家庭名；字段缺省关闭，系统 container 模板开启）。

###### spec.fields.meta.enabled

`boolean` = `...`

是否启用。

###### spec.fields.meta.sizePt

`number` = `...`

字号（pt）：5–6，默认 5.5。

###### spec.fields.name

\{
  `align`: `"left"` \| `"center"`;
  `enabled`: `true`;
  `maxLines`: `number`;
  `sizePt`: `number`;
\} = `...`

名称（必开）。

###### spec.fields.name.align

`"left"` \| `"center"` = `...`

对齐。

###### spec.fields.name.enabled

`true` = `...`

固定开启；名称是标签主信息。

###### spec.fields.name.maxLines

`number` = `...`

最大行数：1–4，默认 3。

###### spec.fields.name.sizePt

`number` = `...`

字号（pt）：6–9，字段缺省 7；系统 40×30 模板为 8。

###### spec.fields.separator

`boolean` = `...`

分隔线（minimal 下必须关闭）。

###### spec.format

`1` = `...`

spec 格式版本，固定 1。

###### spec.kind

`"item"` \| `"container"` = `LabelTemplateKind`

模板种类（与实体类型一致，创建后不可改）。

###### spec.layout

`"minimal"` \| `"standard"` = `LabelLayout`

版式：standard / minimal。

###### spec.media

\{
  `calibratedAt`: `string` \| `null`;
  `material`: `"thermal"` \| `"synthetic"`;
  `note`: `string`;
  `offsetDots`: \{
     `x`: `number`;
     `y`: `number`;
  \};
  `paper`: `"gap"` \| `"continuous"`;
  `presetId`:   \| `"custom"`
     \| `"media-40x30-gap"`
     \| `"media-45x30-gap"`
     \| `"media-48x30-gap"`
     \| `"media-48x40-gap"`
     \| `"media-30x40-gap"`;
  `print`: \{
     `heightCorrectionPermille`: `number`;
     `heightMm`: `number`;
     `widthCorrectionPermille`: `number`;
     `widthMm`: `number`;
  \};
\} = `LabelMediaProfile`

介质档案（内嵌，无新表）。

###### spec.media.calibratedAt

`string` \| `null` = `...`

最近校准时间（ISO-8601 UTC，可空）。

###### spec.media.material

`"thermal"` \| `"synthetic"` = `...`

材质：热敏 / 合成（只影响提示）。

###### spec.media.note

`string` = `...`

校准备注（≤120 字符，可空串）。

###### spec.media.offsetDots

\{
  `x`: `number`;
  `y`: `number`;
\} = `...`

走纸偏移记录（dots，-24..24）；不参与渲染与 renderKey。

###### spec.media.offsetDots.x

`number` = `...`

###### spec.media.offsetDots.y

`number` = `...`

###### spec.media.paper

`"gap"` \| `"continuous"` = `...`

纸张形态：缝标 / 连续纸。

###### spec.media.presetId

  \| `"custom"`
  \| `"media-40x30-gap"`
  \| `"media-45x30-gap"`
  \| `"media-48x30-gap"`
  \| `"media-48x40-gap"`
  \| `"media-30x40-gap"` = `...`

介质预设 id；`custom` 表示自定义纸张。

###### spec.media.print

\{
  `heightCorrectionPermille`: `number`;
  `heightMm`: `number`;
  `widthCorrectionPermille`: `number`;
  `widthMm`: `number`;
\} = `LabelMediaPrint`

打印指引数值与校准修正。

###### spec.media.print.heightCorrectionPermille

`number` = `...`

高度修正（千分比）：-100..100。

###### spec.media.print.heightMm

`number` = `...`

指引中在汉码 App 输入的标签高（mm，1 位小数；范围见 LABEL\_PRINT\_GUIDE\_MM\_LIMITS）。

###### spec.media.print.widthCorrectionPermille

`number` = `...`

宽度修正（千分比）：-100..100（±10%），来自首张测量协议，最多修正 2 次。

###### spec.media.print.widthMm

`number` = `...`

指引中在汉码 App 输入的标签宽（mm，= 标称 mm × 校准修正，1 位小数；范围见 LABEL\_PRINT\_GUIDE\_MM\_LIMITS）。

###### spec.size

\{
  `heightDots`: `number`;
  `widthDots`: `number`;
\} = `...`

画布尺寸（整数 dots）：宽 212–384、高 240–800；layout 下限由服务端校验。

###### spec.size.heightDots

`number` = `...`

高（dots）。

###### spec.size.widthDots

`number` = `...`

宽（dots）。

##### meta

[`LabelsMeta`](../interfaces/LabelsMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `createdAt`: `string`;
  `familyId`: `string` \| `null`;
  `id`: `string`;
  `isDefault`: `boolean`;
  `kind`: `"item"` \| `"container"`;
  `name`: `string`;
  `spec`: \{
     `dpi`: `203`;
     `fields`: \{
        `footer`: \{
           `enabled`: `boolean`;
           `sizePt`: `number`;
           `text`: `string`;
        \};
        `location`: \{
           `align`: `"left"` \| `"center"`;
           `enabled`: `boolean`;
           `maxLines`: `number`;
           `sizePt`: `number`;
        \};
        `meta`: \{
           `enabled`: `boolean`;
           `sizePt`: `number`;
        \};
        `name`: \{
           `align`: `"left"` \| `"center"`;
           `enabled`: `true`;
           `maxLines`: `number`;
           `sizePt`: `number`;
        \};
        `separator`: `boolean`;
     \};
     `format`: `1`;
     `kind`: `"item"` \| `"container"`;
     `layout`: `"minimal"` \| `"standard"`;
     `media`: \{
        `calibratedAt`: `string` \| `null`;
        `material`: `"thermal"` \| `"synthetic"`;
        `note`: `string`;
        `offsetDots`: \{
           `x`: `number`;
           `y`: `number`;
        \};
        `paper`: `"gap"` \| `"continuous"`;
        `presetId`:   \| `"custom"`
           \| `"media-40x30-gap"`
           \| `"media-45x30-gap"`
           \| `"media-48x30-gap"`
           \| `"media-48x40-gap"`
           \| `"media-30x40-gap"`;
        `print`: \{
           `heightCorrectionPermille`: `number`;
           `heightMm`: `number`;
           `widthCorrectionPermille`: `number`;
           `widthMm`: `number`;
        \};
     \};
     `size`: \{
        `heightDots`: `number`;
        `widthDots`: `number`;
     \};
  \};
  `system`: `boolean`;
  `updatedAt`: `string`;
\}\>

新模板视图（201）。

#### Throws

LabelDomainError 422 `LABEL_TEMPLATE_INVALID`/`LABEL_SIZE_UNSUPPORTED`/`VALIDATION_FAILED`（同名）；
404 `NOT_FOUND`（复制来源不存在/跨家庭）。

***

### list()

```ts
list(scope: LabelsScope, kind?: "item" | "container"): Promise<{
  items: {
     createdAt: string;
     familyId: string | null;
     id: string;
     isDefault: boolean;
     kind: "item" | "container";
     name: string;
     spec: {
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
     system: boolean;
     updatedAt: string;
  }[];
}>;
```

列出模板（系统 2 套 + 家庭模板；可按 kind 过滤）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### kind?

`"item"` \| `"container"`

可选种类过滤。

#### Returns

`Promise`\<\{
  `items`: \{
     `createdAt`: `string`;
     `familyId`: `string` \| `null`;
     `id`: `string`;
     `isDefault`: `boolean`;
     `kind`: `"item"` \| `"container"`;
     `name`: `string`;
     `spec`: \{
        `dpi`: `203`;
        `fields`: \{
           `footer`: \{
              `enabled`: `boolean`;
              `sizePt`: `number`;
              `text`: `string`;
           \};
           `location`: \{
              `align`: `"left"` \| `"center"`;
              `enabled`: `boolean`;
              `maxLines`: `number`;
              `sizePt`: `number`;
           \};
           `meta`: \{
              `enabled`: `boolean`;
              `sizePt`: `number`;
           \};
           `name`: \{
              `align`: `"left"` \| `"center"`;
              `enabled`: `true`;
              `maxLines`: `number`;
              `sizePt`: `number`;
           \};
           `separator`: `boolean`;
        \};
        `format`: `1`;
        `kind`: `"item"` \| `"container"`;
        `layout`: `"minimal"` \| `"standard"`;
        `media`: \{
           `calibratedAt`: `string` \| `null`;
           `material`: `"thermal"` \| `"synthetic"`;
           `note`: `string`;
           `offsetDots`: \{
              `x`: `number`;
              `y`: `number`;
           \};
           `paper`: `"gap"` \| `"continuous"`;
           `presetId`:   \| `"custom"`
              \| `"media-40x30-gap"`
              \| `"media-45x30-gap"`
              \| `"media-48x30-gap"`
              \| `"media-48x40-gap"`
              \| `"media-30x40-gap"`;
           `print`: \{
              `heightCorrectionPermille`: `number`;
              `heightMm`: `number`;
              `widthCorrectionPermille`: `number`;
              `widthMm`: `number`;
           \};
        \};
        `size`: \{
           `heightDots`: `number`;
           `widthDots`: `number`;
        \};
     \};
     `system`: `boolean`;
     `updatedAt`: `string`;
  \}[];
\}\>

模板列表视图。

***

### patch()

```ts
patch(
   scope: LabelsScope, 
   templateId: string, 
   input: {
  name?: string;
  spec?: {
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
}, 
   meta: LabelsMeta
): Promise<{
  createdAt: string;
  familyId: string | null;
  id: string;
  isDefault: boolean;
  kind: "item" | "container";
  name: string;
  spec: {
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
  system: boolean;
  updatedAt: string;
}>;
```

原地编辑家庭模板（`kind` 不可改；系统模板 403）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### templateId

`string`

模板 id。

##### input

名称/规格补丁（至少一项由共享 schema 保证）。

###### name?

`string` = `...`

新名称（可选）。

###### spec?

\{
  `dpi`: `203`;
  `fields`: \{
     `footer`: \{
        `enabled`: `boolean`;
        `sizePt`: `number`;
        `text`: `string`;
     \};
     `location`: \{
        `align`: `"left"` \| `"center"`;
        `enabled`: `boolean`;
        `maxLines`: `number`;
        `sizePt`: `number`;
     \};
     `meta`: \{
        `enabled`: `boolean`;
        `sizePt`: `number`;
     \};
     `name`: \{
        `align`: `"left"` \| `"center"`;
        `enabled`: `true`;
        `maxLines`: `number`;
        `sizePt`: `number`;
     \};
     `separator`: `boolean`;
  \};
  `format`: `1`;
  `kind`: `"item"` \| `"container"`;
  `layout`: `"minimal"` \| `"standard"`;
  `media`: \{
     `calibratedAt`: `string` \| `null`;
     `material`: `"thermal"` \| `"synthetic"`;
     `note`: `string`;
     `offsetDots`: \{
        `x`: `number`;
        `y`: `number`;
     \};
     `paper`: `"gap"` \| `"continuous"`;
     `presetId`:   \| `"custom"`
        \| `"media-40x30-gap"`
        \| `"media-45x30-gap"`
        \| `"media-48x30-gap"`
        \| `"media-48x40-gap"`
        \| `"media-30x40-gap"`;
     `print`: \{
        `heightCorrectionPermille`: `number`;
        `heightMm`: `number`;
        `widthCorrectionPermille`: `number`;
        `widthMm`: `number`;
     \};
  \};
  `size`: \{
     `heightDots`: `number`;
     `widthDots`: `number`;
  \};
\} = `...`

新 spec（可选，整体替换）。

###### spec.dpi

`203` = `...`

固定 203dpi。

###### spec.fields

\{
  `footer`: \{
     `enabled`: `boolean`;
     `sizePt`: `number`;
     `text`: `string`;
  \};
  `location`: \{
     `align`: `"left"` \| `"center"`;
     `enabled`: `boolean`;
     `maxLines`: `number`;
     `sizePt`: `number`;
  \};
  `meta`: \{
     `enabled`: `boolean`;
     `sizePt`: `number`;
  \};
  `name`: \{
     `align`: `"left"` \| `"center"`;
     `enabled`: `true`;
     `maxLines`: `number`;
     `sizePt`: `number`;
  \};
  `separator`: `boolean`;
\} = `LabelFields`

槽位配置。

###### spec.fields.footer

\{
  `enabled`: `boolean`;
  `sizePt`: `number`;
  `text`: `string`;
\} = `...`

footer 静态文本。

###### spec.fields.footer.enabled

`boolean` = `...`

是否启用。

###### spec.fields.footer.sizePt

`number` = `...`

字号（pt）：5–6，默认 5.5。

###### spec.fields.footer.text

`string` = `...`

静态文本（≤24 显示列，空串表示不显示）。

###### spec.fields.location

\{
  `align`: `"left"` \| `"center"`;
  `enabled`: `boolean`;
  `maxLines`: `number`;
  `sizePt`: `number`;
\} = `...`

位置（默认开）。

###### spec.fields.location.align

`"left"` \| `"center"` = `...`

对齐。

###### spec.fields.location.enabled

`boolean` = `...`

是否启用（默认开）。

###### spec.fields.location.maxLines

`number` = `...`

最大行数：1–2，默认 2。

###### spec.fields.location.sizePt

`number` = `...`

字号（pt）：5–8，字段缺省 6；系统 40×30 模板为 6.5。

###### spec.fields.meta

\{
  `enabled`: `boolean`;
  `sizePt`: `number`;
\} = `...`

meta（container=颜色名、item=家庭名；字段缺省关闭，系统 container 模板开启）。

###### spec.fields.meta.enabled

`boolean` = `...`

是否启用。

###### spec.fields.meta.sizePt

`number` = `...`

字号（pt）：5–6，默认 5.5。

###### spec.fields.name

\{
  `align`: `"left"` \| `"center"`;
  `enabled`: `true`;
  `maxLines`: `number`;
  `sizePt`: `number`;
\} = `...`

名称（必开）。

###### spec.fields.name.align

`"left"` \| `"center"` = `...`

对齐。

###### spec.fields.name.enabled

`true` = `...`

固定开启；名称是标签主信息。

###### spec.fields.name.maxLines

`number` = `...`

最大行数：1–4，默认 3。

###### spec.fields.name.sizePt

`number` = `...`

字号（pt）：6–9，字段缺省 7；系统 40×30 模板为 8。

###### spec.fields.separator

`boolean` = `...`

分隔线（minimal 下必须关闭）。

###### spec.format

`1` = `...`

spec 格式版本，固定 1。

###### spec.kind

`"item"` \| `"container"` = `LabelTemplateKind`

模板种类（与实体类型一致，创建后不可改）。

###### spec.layout

`"minimal"` \| `"standard"` = `LabelLayout`

版式：standard / minimal。

###### spec.media

\{
  `calibratedAt`: `string` \| `null`;
  `material`: `"thermal"` \| `"synthetic"`;
  `note`: `string`;
  `offsetDots`: \{
     `x`: `number`;
     `y`: `number`;
  \};
  `paper`: `"gap"` \| `"continuous"`;
  `presetId`:   \| `"custom"`
     \| `"media-40x30-gap"`
     \| `"media-45x30-gap"`
     \| `"media-48x30-gap"`
     \| `"media-48x40-gap"`
     \| `"media-30x40-gap"`;
  `print`: \{
     `heightCorrectionPermille`: `number`;
     `heightMm`: `number`;
     `widthCorrectionPermille`: `number`;
     `widthMm`: `number`;
  \};
\} = `LabelMediaProfile`

介质档案（内嵌，无新表）。

###### spec.media.calibratedAt

`string` \| `null` = `...`

最近校准时间（ISO-8601 UTC，可空）。

###### spec.media.material

`"thermal"` \| `"synthetic"` = `...`

材质：热敏 / 合成（只影响提示）。

###### spec.media.note

`string` = `...`

校准备注（≤120 字符，可空串）。

###### spec.media.offsetDots

\{
  `x`: `number`;
  `y`: `number`;
\} = `...`

走纸偏移记录（dots，-24..24）；不参与渲染与 renderKey。

###### spec.media.offsetDots.x

`number` = `...`

###### spec.media.offsetDots.y

`number` = `...`

###### spec.media.paper

`"gap"` \| `"continuous"` = `...`

纸张形态：缝标 / 连续纸。

###### spec.media.presetId

  \| `"custom"`
  \| `"media-40x30-gap"`
  \| `"media-45x30-gap"`
  \| `"media-48x30-gap"`
  \| `"media-48x40-gap"`
  \| `"media-30x40-gap"` = `...`

介质预设 id；`custom` 表示自定义纸张。

###### spec.media.print

\{
  `heightCorrectionPermille`: `number`;
  `heightMm`: `number`;
  `widthCorrectionPermille`: `number`;
  `widthMm`: `number`;
\} = `LabelMediaPrint`

打印指引数值与校准修正。

###### spec.media.print.heightCorrectionPermille

`number` = `...`

高度修正（千分比）：-100..100。

###### spec.media.print.heightMm

`number` = `...`

指引中在汉码 App 输入的标签高（mm，1 位小数；范围见 LABEL\_PRINT\_GUIDE\_MM\_LIMITS）。

###### spec.media.print.widthCorrectionPermille

`number` = `...`

宽度修正（千分比）：-100..100（±10%），来自首张测量协议，最多修正 2 次。

###### spec.media.print.widthMm

`number` = `...`

指引中在汉码 App 输入的标签宽（mm，= 标称 mm × 校准修正，1 位小数；范围见 LABEL\_PRINT\_GUIDE\_MM\_LIMITS）。

###### spec.size

\{
  `heightDots`: `number`;
  `widthDots`: `number`;
\} = `...`

画布尺寸（整数 dots）：宽 212–384、高 240–800；layout 下限由服务端校验。

###### spec.size.heightDots

`number` = `...`

高（dots）。

###### spec.size.widthDots

`number` = `...`

宽（dots）。

##### meta

[`LabelsMeta`](../interfaces/LabelsMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `createdAt`: `string`;
  `familyId`: `string` \| `null`;
  `id`: `string`;
  `isDefault`: `boolean`;
  `kind`: `"item"` \| `"container"`;
  `name`: `string`;
  `spec`: \{
     `dpi`: `203`;
     `fields`: \{
        `footer`: \{
           `enabled`: `boolean`;
           `sizePt`: `number`;
           `text`: `string`;
        \};
        `location`: \{
           `align`: `"left"` \| `"center"`;
           `enabled`: `boolean`;
           `maxLines`: `number`;
           `sizePt`: `number`;
        \};
        `meta`: \{
           `enabled`: `boolean`;
           `sizePt`: `number`;
        \};
        `name`: \{
           `align`: `"left"` \| `"center"`;
           `enabled`: `true`;
           `maxLines`: `number`;
           `sizePt`: `number`;
        \};
        `separator`: `boolean`;
     \};
     `format`: `1`;
     `kind`: `"item"` \| `"container"`;
     `layout`: `"minimal"` \| `"standard"`;
     `media`: \{
        `calibratedAt`: `string` \| `null`;
        `material`: `"thermal"` \| `"synthetic"`;
        `note`: `string`;
        `offsetDots`: \{
           `x`: `number`;
           `y`: `number`;
        \};
        `paper`: `"gap"` \| `"continuous"`;
        `presetId`:   \| `"custom"`
           \| `"media-40x30-gap"`
           \| `"media-45x30-gap"`
           \| `"media-48x30-gap"`
           \| `"media-48x40-gap"`
           \| `"media-30x40-gap"`;
        `print`: \{
           `heightCorrectionPermille`: `number`;
           `heightMm`: `number`;
           `widthCorrectionPermille`: `number`;
           `widthMm`: `number`;
        \};
     \};
     `size`: \{
        `heightDots`: `number`;
        `widthDots`: `number`;
     \};
  \};
  `system`: `boolean`;
  `updatedAt`: `string`;
\}\>

更新后的模板视图。

#### Throws

LabelDomainError 404 `NOT_FOUND`；403 `FORBIDDEN`（系统模板）；
422 `LABEL_TEMPLATE_INVALID`/`LABEL_SIZE_UNSUPPORTED`/`VALIDATION_FAILED`（同名）。

***

### preview()

```ts
preview(scope: LabelsScope, input: {
  kind?: "item" | "container";
  locationPrint?: "off" | "full" | "auto" | "relative";
  sampleCodeId?: string;
  spec?: {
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
  templateId?: string;
}): Promise<{
  heightDots: number;
  previewDataUrl: string;
  previewKey: string;
  qrBoxDots: number;
  warnings: {
     code:   | "LABEL_TEXT_TRUNCATED"
        | "LABEL_TEXT_HIDDEN"
        | "LABEL_FONT_TOO_SMALL"
        | "LABEL_FAMILY_NAME_VISIBLE";
     field?: string;
     message: string;
  }[];
  widthDots: number;
}>;
```

渲染预览（`POST /label-templates/preview`；纯读 0 写）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### input

spec/templateId/kind/sampleCodeId。

###### kind?

`"item"` \| `"container"` = `...`

无模板时的 kind（决定示例字段）。

###### locationPrint?

`"off"` \| `"full"` \| `"auto"` \| `"relative"` = `...`

位置打印模式（缺省 `auto`）。带真实 `sampleCodeId` 时按此模式解析实体位置；
无真实样本实体（模板编辑器示例预览）时沿用旧示例字段，不受此值影响。

###### sampleCodeId?

`string` = `...`

真实码 id；缺省使用 golden 示例码与示例字段。

###### spec?

\{
  `dpi`: `203`;
  `fields`: \{
     `footer`: \{
        `enabled`: `boolean`;
        `sizePt`: `number`;
        `text`: `string`;
     \};
     `location`: \{
        `align`: `"left"` \| `"center"`;
        `enabled`: `boolean`;
        `maxLines`: `number`;
        `sizePt`: `number`;
     \};
     `meta`: \{
        `enabled`: `boolean`;
        `sizePt`: `number`;
     \};
     `name`: \{
        `align`: `"left"` \| `"center"`;
        `enabled`: `true`;
        `maxLines`: `number`;
        `sizePt`: `number`;
     \};
     `separator`: `boolean`;
  \};
  `format`: `1`;
  `kind`: `"item"` \| `"container"`;
  `layout`: `"minimal"` \| `"standard"`;
  `media`: \{
     `calibratedAt`: `string` \| `null`;
     `material`: `"thermal"` \| `"synthetic"`;
     `note`: `string`;
     `offsetDots`: \{
        `x`: `number`;
        `y`: `number`;
     \};
     `paper`: `"gap"` \| `"continuous"`;
     `presetId`:   \| `"custom"`
        \| `"media-40x30-gap"`
        \| `"media-45x30-gap"`
        \| `"media-48x30-gap"`
        \| `"media-48x40-gap"`
        \| `"media-30x40-gap"`;
     `print`: \{
        `heightCorrectionPermille`: `number`;
        `heightMm`: `number`;
        `widthCorrectionPermille`: `number`;
        `widthMm`: `number`;
     \};
  \};
  `size`: \{
     `heightDots`: `number`;
     `widthDots`: `number`;
  \};
\} = `...`

临时 spec（优先）。

###### spec.dpi

`203` = `...`

固定 203dpi。

###### spec.fields

\{
  `footer`: \{
     `enabled`: `boolean`;
     `sizePt`: `number`;
     `text`: `string`;
  \};
  `location`: \{
     `align`: `"left"` \| `"center"`;
     `enabled`: `boolean`;
     `maxLines`: `number`;
     `sizePt`: `number`;
  \};
  `meta`: \{
     `enabled`: `boolean`;
     `sizePt`: `number`;
  \};
  `name`: \{
     `align`: `"left"` \| `"center"`;
     `enabled`: `true`;
     `maxLines`: `number`;
     `sizePt`: `number`;
  \};
  `separator`: `boolean`;
\} = `LabelFields`

槽位配置。

###### spec.fields.footer

\{
  `enabled`: `boolean`;
  `sizePt`: `number`;
  `text`: `string`;
\} = `...`

footer 静态文本。

###### spec.fields.footer.enabled

`boolean` = `...`

是否启用。

###### spec.fields.footer.sizePt

`number` = `...`

字号（pt）：5–6，默认 5.5。

###### spec.fields.footer.text

`string` = `...`

静态文本（≤24 显示列，空串表示不显示）。

###### spec.fields.location

\{
  `align`: `"left"` \| `"center"`;
  `enabled`: `boolean`;
  `maxLines`: `number`;
  `sizePt`: `number`;
\} = `...`

位置（默认开）。

###### spec.fields.location.align

`"left"` \| `"center"` = `...`

对齐。

###### spec.fields.location.enabled

`boolean` = `...`

是否启用（默认开）。

###### spec.fields.location.maxLines

`number` = `...`

最大行数：1–2，默认 2。

###### spec.fields.location.sizePt

`number` = `...`

字号（pt）：5–8，字段缺省 6；系统 40×30 模板为 6.5。

###### spec.fields.meta

\{
  `enabled`: `boolean`;
  `sizePt`: `number`;
\} = `...`

meta（container=颜色名、item=家庭名；字段缺省关闭，系统 container 模板开启）。

###### spec.fields.meta.enabled

`boolean` = `...`

是否启用。

###### spec.fields.meta.sizePt

`number` = `...`

字号（pt）：5–6，默认 5.5。

###### spec.fields.name

\{
  `align`: `"left"` \| `"center"`;
  `enabled`: `true`;
  `maxLines`: `number`;
  `sizePt`: `number`;
\} = `...`

名称（必开）。

###### spec.fields.name.align

`"left"` \| `"center"` = `...`

对齐。

###### spec.fields.name.enabled

`true` = `...`

固定开启；名称是标签主信息。

###### spec.fields.name.maxLines

`number` = `...`

最大行数：1–4，默认 3。

###### spec.fields.name.sizePt

`number` = `...`

字号（pt）：6–9，字段缺省 7；系统 40×30 模板为 8。

###### spec.fields.separator

`boolean` = `...`

分隔线（minimal 下必须关闭）。

###### spec.format

`1` = `...`

spec 格式版本，固定 1。

###### spec.kind

`"item"` \| `"container"` = `LabelTemplateKind`

模板种类（与实体类型一致，创建后不可改）。

###### spec.layout

`"minimal"` \| `"standard"` = `LabelLayout`

版式：standard / minimal。

###### spec.media

\{
  `calibratedAt`: `string` \| `null`;
  `material`: `"thermal"` \| `"synthetic"`;
  `note`: `string`;
  `offsetDots`: \{
     `x`: `number`;
     `y`: `number`;
  \};
  `paper`: `"gap"` \| `"continuous"`;
  `presetId`:   \| `"custom"`
     \| `"media-40x30-gap"`
     \| `"media-45x30-gap"`
     \| `"media-48x30-gap"`
     \| `"media-48x40-gap"`
     \| `"media-30x40-gap"`;
  `print`: \{
     `heightCorrectionPermille`: `number`;
     `heightMm`: `number`;
     `widthCorrectionPermille`: `number`;
     `widthMm`: `number`;
  \};
\} = `LabelMediaProfile`

介质档案（内嵌，无新表）。

###### spec.media.calibratedAt

`string` \| `null` = `...`

最近校准时间（ISO-8601 UTC，可空）。

###### spec.media.material

`"thermal"` \| `"synthetic"` = `...`

材质：热敏 / 合成（只影响提示）。

###### spec.media.note

`string` = `...`

校准备注（≤120 字符，可空串）。

###### spec.media.offsetDots

\{
  `x`: `number`;
  `y`: `number`;
\} = `...`

走纸偏移记录（dots，-24..24）；不参与渲染与 renderKey。

###### spec.media.offsetDots.x

`number` = `...`

###### spec.media.offsetDots.y

`number` = `...`

###### spec.media.paper

`"gap"` \| `"continuous"` = `...`

纸张形态：缝标 / 连续纸。

###### spec.media.presetId

  \| `"custom"`
  \| `"media-40x30-gap"`
  \| `"media-45x30-gap"`
  \| `"media-48x30-gap"`
  \| `"media-48x40-gap"`
  \| `"media-30x40-gap"` = `...`

介质预设 id；`custom` 表示自定义纸张。

###### spec.media.print

\{
  `heightCorrectionPermille`: `number`;
  `heightMm`: `number`;
  `widthCorrectionPermille`: `number`;
  `widthMm`: `number`;
\} = `LabelMediaPrint`

打印指引数值与校准修正。

###### spec.media.print.heightCorrectionPermille

`number` = `...`

高度修正（千分比）：-100..100。

###### spec.media.print.heightMm

`number` = `...`

指引中在汉码 App 输入的标签高（mm，1 位小数；范围见 LABEL\_PRINT\_GUIDE\_MM\_LIMITS）。

###### spec.media.print.widthCorrectionPermille

`number` = `...`

宽度修正（千分比）：-100..100（±10%），来自首张测量协议，最多修正 2 次。

###### spec.media.print.widthMm

`number` = `...`

指引中在汉码 App 输入的标签宽（mm，= 标称 mm × 校准修正，1 位小数；范围见 LABEL\_PRINT\_GUIDE\_MM\_LIMITS）。

###### spec.size

\{
  `heightDots`: `number`;
  `widthDots`: `number`;
\} = `...`

画布尺寸（整数 dots）：宽 212–384、高 240–800；layout 下限由服务端校验。

###### spec.size.heightDots

`number` = `...`

高（dots）。

###### spec.size.widthDots

`number` = `...`

宽（dots）。

###### templateId?

`string` = `...`

模板 id（spec 缺省时使用）。

#### Returns

`Promise`\<\{
  `heightDots`: `number`;
  `previewDataUrl`: `string`;
  `previewKey`: `string`;
  `qrBoxDots`: `number`;
  `warnings`: \{
     `code`:   \| `"LABEL_TEXT_TRUNCATED"`
        \| `"LABEL_TEXT_HIDDEN"`
        \| `"LABEL_FONT_TOO_SMALL"`
        \| `"LABEL_FAMILY_NAME_VISIBLE"`;
     `field?`: `string`;
     `message`: `string`;
  \}[];
  `widthDots`: `number`;
\}\>

预览结果（data URL + warnings + 尺寸 + previewKey）。

#### Throws

LabelDomainError 422 聚合阻断；500 `LABEL_RENDER_FAILED`（渲染器未装配/渲染失败）。

***

### remove()

```ts
remove(
   scope: LabelsScope, 
   templateId: string, 
   meta: LabelsMeta
): Promise<void>;
```

删除家庭模板（默认模板删除后该 kind 回退系统内置；重复删除 404）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### templateId

`string`

模板 id。

##### meta

[`LabelsMeta`](../interfaces/LabelsMeta.md)

请求元信息。

#### Returns

`Promise`\<`void`\>

#### Throws

LabelDomainError 404 `NOT_FOUND`；403 `FORBIDDEN`（系统模板）。

***

### resolve()

```ts
resolve(
   familyId: string, 
   kind: "item" | "container", 
   templateId?: string
): Promise<TemplateRow>;
```

解析生效模板（渲染/记录/码详情共用）。

#### Parameters

##### familyId

`string`

家庭 id。

##### kind

`"item"` \| `"container"`

模板种类。

##### templateId?

`string`

显式模板 id（可选）。

#### Returns

`Promise`\<`TemplateRow`\>

模板行。

#### Throws

LabelDomainError 404 `NOT_FOUND`（显式模板不存在/跨家庭）；422 `CODE_TYPE_MISMATCH`（kind 不符）。

#### Implementation of

[`LabelTemplateResolver`](../interfaces/LabelTemplateResolver.md).[`resolve`](../interfaces/LabelTemplateResolver.md#resolve)

***

### setDefault()

```ts
setDefault(
   scope: LabelsScope, 
   templateId: string, 
   meta: LabelsMeta
): Promise<{
  createdAt: string;
  familyId: string | null;
  id: string;
  isDefault: boolean;
  kind: "item" | "container";
  name: string;
  spec: {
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
  system: boolean;
  updatedAt: string;
}>;
```

设为该 kind 家庭默认（旧默认同事务清除；系统模板 403；幂等）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### templateId

`string`

模板 id。

##### meta

[`LabelsMeta`](../interfaces/LabelsMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `createdAt`: `string`;
  `familyId`: `string` \| `null`;
  `id`: `string`;
  `isDefault`: `boolean`;
  `kind`: `"item"` \| `"container"`;
  `name`: `string`;
  `spec`: \{
     `dpi`: `203`;
     `fields`: \{
        `footer`: \{
           `enabled`: `boolean`;
           `sizePt`: `number`;
           `text`: `string`;
        \};
        `location`: \{
           `align`: `"left"` \| `"center"`;
           `enabled`: `boolean`;
           `maxLines`: `number`;
           `sizePt`: `number`;
        \};
        `meta`: \{
           `enabled`: `boolean`;
           `sizePt`: `number`;
        \};
        `name`: \{
           `align`: `"left"` \| `"center"`;
           `enabled`: `true`;
           `maxLines`: `number`;
           `sizePt`: `number`;
        \};
        `separator`: `boolean`;
     \};
     `format`: `1`;
     `kind`: `"item"` \| `"container"`;
     `layout`: `"minimal"` \| `"standard"`;
     `media`: \{
        `calibratedAt`: `string` \| `null`;
        `material`: `"thermal"` \| `"synthetic"`;
        `note`: `string`;
        `offsetDots`: \{
           `x`: `number`;
           `y`: `number`;
        \};
        `paper`: `"gap"` \| `"continuous"`;
        `presetId`:   \| `"custom"`
           \| `"media-40x30-gap"`
           \| `"media-45x30-gap"`
           \| `"media-48x30-gap"`
           \| `"media-48x40-gap"`
           \| `"media-30x40-gap"`;
        `print`: \{
           `heightCorrectionPermille`: `number`;
           `heightMm`: `number`;
           `widthCorrectionPermille`: `number`;
           `widthMm`: `number`;
        \};
     \};
     `size`: \{
        `heightDots`: `number`;
        `widthDots`: `number`;
     \};
  \};
  `system`: `boolean`;
  `updatedAt`: `string`;
\}\>

设为默认后的模板视图。

#### Throws

LabelDomainError 404 `NOT_FOUND`；403 `FORBIDDEN`（系统模板）。
