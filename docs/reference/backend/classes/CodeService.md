# Class: CodeService

码生命周期服务。

## Constructors

### Constructor

```ts
new CodeService(options: CodeServiceOptions): CodeService;
```

#### Parameters

##### options

[`CodeServiceOptions`](../interfaces/CodeServiceOptions.md)

事务/端口/模板解析/origin/时钟。

#### Returns

`CodeService`

## Methods

### detail()

```ts
detail(scope: LabelsScope, codeId: string): Promise<{
  bindings: {
     boundAt: string;
     closeReason: "retired" | "entity_purged" | "transferred" | null;
     entityId: string;
     entityNameSnapshot: string;
     entityType: "item" | "container";
     id: string;
     unboundAt: string | null;
  }[];
  code: string;
  createdAt: string;
  entityId: string;
  entityName: string;
  entityType: "item" | "container";
  id: string;
  locationShort: string | null;
  printSummary: {
     contentUpdated: boolean;
     exportCount: number;
     lastExportedAt: string | null;
     state: "retired" | "unprinted" | "exported" | "stuck";
     stuckAt: string | null;
  };
  recentPrints: {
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
  retiredAt: string | null;
  retiredReason:   | "manual"
     | "label_lost"
     | "label_damaged"
     | "replaced_by_transfer"
     | "entity_purged"
     | null;
  state: "active" | "retired";
  template: {
     id: string;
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
  };
  updatedAt: string;
}>;
```

码详情（`GET /codes/:id`；码口径：绑定历史 + 最近 20 条导出记录 + 模板摘要）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### codeId

`string`

码 id。

#### Returns

`Promise`\<\{
  `bindings`: \{
     `boundAt`: `string`;
     `closeReason`: `"retired"` \| `"entity_purged"` \| `"transferred"` \| `null`;
     `entityId`: `string`;
     `entityNameSnapshot`: `string`;
     `entityType`: `"item"` \| `"container"`;
     `id`: `string`;
     `unboundAt`: `string` \| `null`;
  \}[];
  `code`: `string`;
  `createdAt`: `string`;
  `entityId`: `string`;
  `entityName`: `string`;
  `entityType`: `"item"` \| `"container"`;
  `id`: `string`;
  `locationShort`: `string` \| `null`;
  `printSummary`: \{
     `contentUpdated`: `boolean`;
     `exportCount`: `number`;
     `lastExportedAt`: `string` \| `null`;
     `state`: `"retired"` \| `"unprinted"` \| `"exported"` \| `"stuck"`;
     `stuckAt`: `string` \| `null`;
  \};
  `recentPrints`: \{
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
  `retiredAt`: `string` \| `null`;
  `retiredReason`:   \| `"manual"`
     \| `"label_lost"`
     \| `"label_damaged"`
     \| `"replaced_by_transfer"`
     \| `"entity_purged"`
     \| `null`;
  `state`: `"active"` \| `"retired"`;
  `template`: \{
     `id`: `string`;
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
  \};
  `updatedAt`: `string`;
\}\>

码详情。

#### Throws

LabelDomainError 404 `CODE_NOT_FOUND`（不存在/跨家庭）；409 `CODE_INCONSISTENT`。

***

### issue()

```ts
issue(
   scope: LabelsScope, 
   input: {
  entityId: string;
  entityType: "item" | "container";
}, 
   meta: LabelsMeta
): Promise<{
  code: string;
  createdAt: string;
  entityId: string;
  entityName: string;
  entityType: "item" | "container";
  id: string;
  locationShort: string | null;
  printSummary: {
     contentUpdated: boolean;
     exportCount: number;
     lastExportedAt: string | null;
     state: "retired" | "unprinted" | "exported" | "stuck";
     stuckAt: string | null;
  };
  retiredAt: string | null;
  retiredReason:   | "manual"
     | "label_lost"
     | "label_damaged"
     | "replaced_by_transfer"
     | "entity_purged"
     | null;
  state: "active" | "retired";
  updatedAt: string;
}>;
```

为无码实体补发码并绑定（`POST /codes`；非幂等）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### input

实体类型/id。

###### entityId

`string` = `Id`

实体 id（必须同家庭、存在、未软删且无开放绑定）。

###### entityType

`"item"` \| `"container"` = `EntityType`

实体类型。

##### meta

[`LabelsMeta`](../interfaces/LabelsMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `code`: `string`;
  `createdAt`: `string`;
  `entityId`: `string`;
  `entityName`: `string`;
  `entityType`: `"item"` \| `"container"`;
  `id`: `string`;
  `locationShort`: `string` \| `null`;
  `printSummary`: \{
     `contentUpdated`: `boolean`;
     `exportCount`: `number`;
     `lastExportedAt`: `string` \| `null`;
     `state`: `"retired"` \| `"unprinted"` \| `"exported"` \| `"stuck"`;
     `stuckAt`: `string` \| `null`;
  \};
  `retiredAt`: `string` \| `null`;
  `retiredReason`:   \| `"manual"`
     \| `"label_lost"`
     \| `"label_damaged"`
     \| `"replaced_by_transfer"`
     \| `"entity_purged"`
     \| `null`;
  `state`: `"active"` \| `"retired"`;
  `updatedAt`: `string`;
\}\>

码视图（201）。

#### Throws

LabelDomainError 404 `NOT_FOUND`（实体不存在/软删/跨家庭）；
409 `CODE_ALREADY_BOUND`（已有开放绑定）；409 `CODE_SPACE_EXHAUSTED`（序列耗尽）。

***

### list()

```ts
list(scope: LabelsScope, query: LabelEntityListQuery): Promise<{
  hasMore: boolean;
  items: {
     code:   | {
        code: string;
        id: string;
        retiredAt: string | null;
        retiredReason:   | "manual"
           | "label_lost"
           | "label_damaged"
           | "replaced_by_transfer"
           | "entity_purged"
           | null;
        state: "active" | "retired";
      }
        | null;
     contentUpdated: boolean;
     entityCreatedAt: string;
     entityDeleted: boolean;
     entityId: string;
     entityName: string;
     entityType: "item" | "container";
     locationShort: string | null;
     printState: "retired" | "unprinted" | "exported" | "stuck" | "noCode";
     printSummary: {
        exportCount: number;
        lastExportedAt: string | null;
        stuckAt: string | null;
     };
  }[];
  nextCursor: string | null;
  total?: number;
}>;
```

实体口径标签列表（`GET /codes`）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### query

`LabelEntityListQuery`

筛选/游标。

#### Returns

`Promise`\<\{
  `hasMore`: `boolean`;
  `items`: \{
     `code`:   \| \{
        `code`: `string`;
        `id`: `string`;
        `retiredAt`: `string` \| `null`;
        `retiredReason`:   \| `"manual"`
           \| `"label_lost"`
           \| `"label_damaged"`
           \| `"replaced_by_transfer"`
           \| `"entity_purged"`
           \| `null`;
        `state`: `"active"` \| `"retired"`;
      \}
        \| `null`;
     `contentUpdated`: `boolean`;
     `entityCreatedAt`: `string`;
     `entityDeleted`: `boolean`;
     `entityId`: `string`;
     `entityName`: `string`;
     `entityType`: `"item"` \| `"container"`;
     `locationShort`: `string` \| `null`;
     `printState`: `"retired"` \| `"unprinted"` \| `"exported"` \| `"stuck"` \| `"noCode"`;
     `printSummary`: \{
        `exportCount`: `number`;
        `lastExportedAt`: `string` \| `null`;
        `stuckAt`: `string` \| `null`;
     \};
  \}[];
  `nextCursor`: `string` \| `null`;
  `total?`: `number`;
\}\>

游标分页实体视图。

***

### resolve()

```ts
resolve(scope: LabelsScope, input: 
  | {
  raw: string;
}
  | {
  code: string;
}): Promise<
  | {
  code: string;
  codeId: string;
  container?: {
     cabinetId: string;
     cellKey: string | null;
     color: string | null;
     id: string;
     itemCount: number;
     name: string;
  };
  entityType: "item" | "container";
  item?: {
     categoryPath: string | null;
     id: string;
     name: string;
     photoFileId: string | null;
     quantity: number;
     status: string;
     unit: string;
  };
  kind: "hit";
  location: {
     cabinetId: string | null;
     cabinetName: string | null;
     cellKey: string | null;
     containerId: string | null;
     path: string;
     roomName: string | null;
  };
}
  | {
  code: string;
  codeId: string;
  entityId: string;
  entityType: "item" | "container";
  kind: "target_deleted";
  restoreAvailable: true;
}
  | {
  code: string;
  codeId: string;
  kind: "retired";
  retiredAt: string | null;
  retiredReason:   | "manual"
     | "label_lost"
     | "label_damaged"
     | "replaced_by_transfer"
     | "entity_purged"
     | null;
}
  | {
  kind: "unknown";
}>;
```

解析扫码原文或手输码串（`POST /codes/resolve`；只读 0 写）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### input

  \| \{
  `raw`: `string`;
\}
  \| \{
  `code`: `string`;
\}

`{raw}` 或 `{code}`。

#### Returns

`Promise`\<
  \| \{
  `code`: `string`;
  `codeId`: `string`;
  `container?`: \{
     `cabinetId`: `string`;
     `cellKey`: `string` \| `null`;
     `color`: `string` \| `null`;
     `id`: `string`;
     `itemCount`: `number`;
     `name`: `string`;
  \};
  `entityType`: `"item"` \| `"container"`;
  `item?`: \{
     `categoryPath`: `string` \| `null`;
     `id`: `string`;
     `name`: `string`;
     `photoFileId`: `string` \| `null`;
     `quantity`: `number`;
     `status`: `string`;
     `unit`: `string`;
  \};
  `kind`: `"hit"`;
  `location`: \{
     `cabinetId`: `string` \| `null`;
     `cabinetName`: `string` \| `null`;
     `cellKey`: `string` \| `null`;
     `containerId`: `string` \| `null`;
     `path`: `string`;
     `roomName`: `string` \| `null`;
  \};
\}
  \| \{
  `code`: `string`;
  `codeId`: `string`;
  `entityId`: `string`;
  `entityType`: `"item"` \| `"container"`;
  `kind`: `"target_deleted"`;
  `restoreAvailable`: `true`;
\}
  \| \{
  `code`: `string`;
  `codeId`: `string`;
  `kind`: `"retired"`;
  `retiredAt`: `string` \| `null`;
  `retiredReason`:   \| `"manual"`
     \| `"label_lost"`
     \| `"label_damaged"`
     \| `"replaced_by_transfer"`
     \| `"entity_purged"`
     \| `null`;
\}
  \| \{
  `kind`: `"unknown"`;
\}\>

判别联合结果。

#### Throws

LabelDomainError 422 `CODE_INVALID`/`CODE_CHECKSUM_FAILED`；
404 `CODE_NOT_FOUND`（非本家庭）；409 `CODE_INCONSISTENT`（异常数据）。

***

### retire()

```ts
retire(
   scope: LabelsScope, 
   codeId: string, 
   input: {
  reason: "manual" | "label_lost" | "label_damaged";
}, 
   meta: LabelsMeta
): Promise<{
  code: string;
  createdAt: string;
  entityId: string;
  entityName: string;
  entityType: "item" | "container";
  id: string;
  locationShort: string | null;
  printSummary: {
     contentUpdated: boolean;
     exportCount: number;
     lastExportedAt: string | null;
     state: "retired" | "unprinted" | "exported" | "stuck";
     stuckAt: string | null;
  };
  retiredAt: string | null;
  retiredReason:   | "manual"
     | "label_lost"
     | "label_damaged"
     | "replaced_by_transfer"
     | "entity_purged"
     | null;
  state: "active" | "retired";
  updatedAt: string;
}>;
```

退役码（`POST /codes/:id/retire`；已退役重复调用 200 幂等且不重复审计）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### codeId

`string`

码 id。

##### input

退役原因（API 只接受 label_lost/label_damaged/manual）。

###### reason

`"manual"` \| `"label_lost"` \| `"label_damaged"` = `...`

退役原因：标签丢失 / 标签损坏 / 人工。

##### meta

[`LabelsMeta`](../interfaces/LabelsMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `code`: `string`;
  `createdAt`: `string`;
  `entityId`: `string`;
  `entityName`: `string`;
  `entityType`: `"item"` \| `"container"`;
  `id`: `string`;
  `locationShort`: `string` \| `null`;
  `printSummary`: \{
     `contentUpdated`: `boolean`;
     `exportCount`: `number`;
     `lastExportedAt`: `string` \| `null`;
     `state`: `"retired"` \| `"unprinted"` \| `"exported"` \| `"stuck"`;
     `stuckAt`: `string` \| `null`;
  \};
  `retiredAt`: `string` \| `null`;
  `retiredReason`:   \| `"manual"`
     \| `"label_lost"`
     \| `"label_damaged"`
     \| `"replaced_by_transfer"`
     \| `"entity_purged"`
     \| `null`;
  `state`: `"active"` \| `"retired"`;
  `updatedAt`: `string`;
\}\>

退役后的码视图。

#### Throws

LabelDomainError 404 `CODE_NOT_FOUND`；409 `CODE_INCONSISTENT`（active 无绑定）。

***

### summary()

```ts
summary(scope: LabelsScope, query: LabelSummaryQuery): Promise<{
  byType: {
     container: {
        contentUpdated: number;
        exported: number;
        noCode: number;
        retired: number;
        stuck: number;
        total: number;
        unprinted: number;
     };
     item: {
        contentUpdated: number;
        exported: number;
        noCode: number;
        retired: number;
        stuck: number;
        total: number;
        unprinted: number;
     };
  };
  codes: {
     active: number;
     retired: number;
  };
  contentUpdated: number;
  entities: {
     exported: number;
     noCode: number;
     retired: number;
     stuck: number;
     unprinted: number;
  };
  generatedAt: string;
  scope: {
     cabinetId?: string;
     entityType?: "item" | "container";
     roomId?: string;
  };
  total: number;
}>;
```

标签汇总（`GET /codes/summary`）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### query

`LabelSummaryQuery`

类型/房间/柜体筛选。

#### Returns

`Promise`\<\{
  `byType`: \{
     `container`: \{
        `contentUpdated`: `number`;
        `exported`: `number`;
        `noCode`: `number`;
        `retired`: `number`;
        `stuck`: `number`;
        `total`: `number`;
        `unprinted`: `number`;
     \};
     `item`: \{
        `contentUpdated`: `number`;
        `exported`: `number`;
        `noCode`: `number`;
        `retired`: `number`;
        `stuck`: `number`;
        `total`: `number`;
        `unprinted`: `number`;
     \};
  \};
  `codes`: \{
     `active`: `number`;
     `retired`: `number`;
  \};
  `contentUpdated`: `number`;
  `entities`: \{
     `exported`: `number`;
     `noCode`: `number`;
     `retired`: `number`;
     `stuck`: `number`;
     `unprinted`: `number`;
  \};
  `generatedAt`: `string`;
  `scope`: \{
     `cabinetId?`: `string`;
     `entityType?`: `"item"` \| `"container"`;
     `roomId?`: `string`;
  \};
  `total`: `number`;
\}\>

实体口径分桶 + 码口径计数。

***

### transfer()

```ts
transfer(
   scope: LabelsScope, 
   codeId: string, 
   input: {
  entityId: string;
  entityType: "item" | "container";
}, 
   meta: LabelsMeta
): Promise<{
  code: {
     code: string;
     createdAt: string;
     entityId: string;
     entityName: string;
     entityType: "item" | "container";
     id: string;
     locationShort: string | null;
     printSummary: {
        contentUpdated: boolean;
        exportCount: number;
        lastExportedAt: string | null;
        state: "retired" | "unprinted" | "exported" | "stuck";
        stuckAt: string | null;
     };
     retiredAt: string | null;
     retiredReason:   | "manual"
        | "label_lost"
        | "label_damaged"
        | "replaced_by_transfer"
        | "entity_purged"
        | null;
     state: "active" | "retired";
     updatedAt: string;
  };
  from: {
     entityId: string;
     entityName: string;
     entityType: "item" | "container";
  };
  idempotent?: boolean;
  replaced:   | {
     code: string;
     codeId: string;
     retiredAt: string;
   }
     | null;
  to: {
     entityId: string;
     entityName: string;
     entityType: "item" | "container";
  };
}>;
```

转移标签（`POST /codes/:id/transfer`；单动作、无 409 死路）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### codeId

`string`

码 id。

##### input

目标实体类型/id。

###### entityId

`string` = `Id`

目标实体 id（同家庭、未软删、非当前实体）。

###### entityType

`"item"` \| `"container"` = `EntityType`

目标实体类型（须与码类型一致）。

##### meta

[`LabelsMeta`](../interfaces/LabelsMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `code`: \{
     `code`: `string`;
     `createdAt`: `string`;
     `entityId`: `string`;
     `entityName`: `string`;
     `entityType`: `"item"` \| `"container"`;
     `id`: `string`;
     `locationShort`: `string` \| `null`;
     `printSummary`: \{
        `contentUpdated`: `boolean`;
        `exportCount`: `number`;
        `lastExportedAt`: `string` \| `null`;
        `state`: `"retired"` \| `"unprinted"` \| `"exported"` \| `"stuck"`;
        `stuckAt`: `string` \| `null`;
     \};
     `retiredAt`: `string` \| `null`;
     `retiredReason`:   \| `"manual"`
        \| `"label_lost"`
        \| `"label_damaged"`
        \| `"replaced_by_transfer"`
        \| `"entity_purged"`
        \| `null`;
     `state`: `"active"` \| `"retired"`;
     `updatedAt`: `string`;
  \};
  `from`: \{
     `entityId`: `string`;
     `entityName`: `string`;
     `entityType`: `"item"` \| `"container"`;
  \};
  `idempotent?`: `boolean`;
  `replaced`:   \| \{
     `code`: `string`;
     `codeId`: `string`;
     `retiredAt`: `string`;
   \}
     \| `null`;
  `to`: \{
     `entityId`: `string`;
     `entityName`: `string`;
     `entityType`: `"item"` \| `"container"`;
  \};
\}\>

转移结果（含被同事务退役的目标旧码）。

#### Throws

LabelDomainError 409 `CODE_RETIRED`；422 `CODE_TYPE_MISMATCH`；404 `NOT_FOUND`；
409 `CODE_INCONSISTENT`（源码不再处于当前绑定）；目标已绑本码时 200 幂等。
