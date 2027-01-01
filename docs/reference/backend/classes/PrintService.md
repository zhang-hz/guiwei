# Class: PrintService

记录服务。

## Constructors

### Constructor

```ts
new PrintService(options: PrintServiceOptions): PrintService;
```

#### Parameters

##### options

[`PrintServiceOptions`](../interfaces/PrintServiceOptions.md)

事务/端口/模板解析/渲染/时钟。

#### Returns

`PrintService`

## Methods

### create()

```ts
create(
   scope: LabelsScope, 
   input: {
  action: "exported" | "stuck" | "shared";
  codeIds?: string[];
  items?: {
     codeId: string;
     renderKey?: string;
  }[];
  locationPrint?: "off" | "full" | "auto" | "relative";
  renderKey?: string;
  templateId?: string;
  variant?: "png_1x" | "png_2x" | "label_pdf" | "batch_pdf";
}, 
   meta: LabelsMeta
): Promise<CreatePrintsResult>;
```

写打印动作记录（`POST /label-prints`）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### input

三类动作与载荷矩阵（共享 schema 已做结构校验）。

###### action

`"exported"` \| `"stuck"` \| `"shared"` = `LabelPrintAction`

动作：exported / shared / stuck。

###### codeIds?

`string`[] = `...`

批量码 id 列表（与服务端 batch renderKey 配对）。

###### items?

\{
  `codeId`: `string`;
  `renderKey?`: `string`;
\}[] = `...`

逐码条目（1..100）。

###### locationPrint?

`"off"` \| `"full"` \| `"auto"` \| `"relative"` = `...`

位置打印模式（缺省 `auto`）；写记录时按同一模式重算 renderKey 校验。
`stuck` 不使用（克隆最近导出/分享记录）。

###### renderKey?

`string` = `...`

批量 renderKey（64 hex；仅 `codeIds` 模式）。

###### templateId?

`string` = `...`

模板 id（服务端按当前 spec 重算 renderKey 校验）。

###### variant?

`"png_1x"` \| `"png_2x"` \| `"label_pdf"` \| `"batch_pdf"` = `...`

输出变体：exported/shared 必填且受动作矩阵约束；stuck 禁止。

##### meta

[`LabelsMeta`](../interfaces/LabelsMeta.md)

请求元信息（未写审计，仅用于事务 requestId）。

#### Returns

`Promise`\<[`CreatePrintsResult`](../interfaces/CreatePrintsResult.md)\>

记录列表与 stuck 幂等标记。

#### Throws

LabelDomainError 404 `CODE_NOT_FOUND`；409 `CODE_RETIRED`/`LABEL_RENDER_KEY_STALE`；
422 `VALIDATION_FAILED`/`LABEL_EXPORT_REQUIRED`/`CODE_TYPE_MISMATCH`；500 `LABEL_RENDER_FAILED`。

***

### list()

```ts
list(scope: LabelsScope, query: {
  action?: "exported" | "shared";
  codeId?: string;
  cursor?: string;
  entityId?: string;
  entityType?: "item" | "container";
  limit: number;
  range: "all" | "today" | "7d";
}): Promise<{
  hasMore: boolean;
  items: {
     action: "exported" | "stuck" | "shared";
     actorName: string | null;
     canReprint: boolean;
     code: string;
     codeId: string;
     createdAt: string;
     disabledReason: "retired" | "entity_deleted" | "entity_missing" | null;
     entityId: string;
     entityNameSnapshot: string;
     entityType: "item" | "container";
     fieldsSnapshot: {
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
     heightDots: number;
     id: string;
     rendererVersion: string;
     renderKey: string;
     templateId: string | null;
     templateNameSnapshot: string;
     templateSnapshot: {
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
     variant: "png_1x" | "png_2x" | "label_pdf" | "batch_pdf";
     widthDots: number;
  }[];
  nextCursor: string | null;
  total: number;
}>;
```

列出记录（`GET /label-prints`；默认只列 exported/shared，返回 total）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### query

码/实体/动作/时间范围 + 游标/limit。

###### action?

`"exported"` \| `"shared"` = `...`

动作过滤：默认 exported+shared（stuck 不单独成行）。

###### codeId?

`string` = `...`

码 id 过滤。

###### cursor?

`string` = `...`

游标（不透明）。

###### entityId?

`string` = `...`

实体 id 过滤（必须与 entityType 同传才会生效）。

###### entityType?

`"item"` \| `"container"` = `...`

实体类型过滤。

###### limit

`number` = `...`

每页条数（1–100，默认 20）。

###### range

`"all"` \| `"today"` \| `"7d"` = `...`

时间范围：家庭时区自然日；默认 all。

#### Returns

`Promise`\<\{
  `hasMore`: `boolean`;
  `items`: \{
     `action`: `"exported"` \| `"stuck"` \| `"shared"`;
     `actorName`: `string` \| `null`;
     `canReprint`: `boolean`;
     `code`: `string`;
     `codeId`: `string`;
     `createdAt`: `string`;
     `disabledReason`: `"retired"` \| `"entity_deleted"` \| `"entity_missing"` \| `null`;
     `entityId`: `string`;
     `entityNameSnapshot`: `string`;
     `entityType`: `"item"` \| `"container"`;
     `fieldsSnapshot`: \{
        `displayWidths`: \{
           `footer`: `number`;
           `location`: `number`;
           `meta`: `number`;
           `name`: `number`;
        \};
        `footer`: `string` \| `null`;
        `location`: `string` \| `null`;
        `meta`: `string` \| `null`;
        `name`: `string`;
        `shortCode`: `string`;
     \};
     `heightDots`: `number`;
     `id`: `string`;
     `rendererVersion`: `string`;
     `renderKey`: `string`;
     `templateId`: `string` \| `null`;
     `templateNameSnapshot`: `string`;
     `templateSnapshot`: \{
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
     `variant`: `"png_1x"` \| `"png_2x"` \| `"label_pdf"` \| `"batch_pdf"`;
     `widthDots`: `number`;
  \}[];
  `nextCursor`: `string` \| `null`;
  `total`: `number`;
\}\>

记录分页响应。
