# Class: AdminItemsService

管理台物品服务。

## Constructors

### Constructor

```ts
new AdminItemsService(options: AdminItemsServiceOptions): AdminItemsService;
```

#### Parameters

##### options

[`AdminItemsServiceOptions`](../interfaces/AdminItemsServiceOptions.md)

事务、物品服务、导入文件端口、owner 释放端口与可选库存风险端口。

#### Returns

`AdminItemsService`

## Methods

### applyImport()

```ts
applyImport(
   scope: ItemScope, 
   input: {
  contentHash: string;
  fileId: string;
}, 
   requestId: string
): Promise<{
  batchId: string;
  contentHash: string;
  failed: number;
  items: {
     code: string | null;
     index: number;
     itemId: string;
     message: string | null;
     ok: boolean;
     version: number | null;
  }[];
  requestId: string;
  succeeded: number;
  total: number;
}>;
```

CSV 导入应用（幂等：HTTP 幂等键 + 文件内容哈希唯一；按批记录创建物品供回滚）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域。

##### input

文件 id 与内容哈希。

###### contentHash

`string`

###### fileId

`string`

##### requestId

`string`

请求标识。

#### Returns

`Promise`\<\{
  `batchId`: `string`;
  `contentHash`: `string`;
  `failed`: `number`;
  `items`: \{
     `code`: `string` \| `null`;
     `index`: `number`;
     `itemId`: `string`;
     `message`: `string` \| `null`;
     `ok`: `boolean`;
     `version`: `number` \| `null`;
  \}[];
  `requestId`: `string`;
  `succeeded`: `number`;
  `total`: `number`;
\}\>

契约 `ImportApplyResponse`（逐行结果 + 批次 id）。

#### Throws

import('./errors.js').AdminDomainError 哈希不一致/格式非法（422）、
  同内容或同请求已导入（409）。

***

### bulk()

```ts
bulk(
   scope: ItemScope, 
   request: {
  action: "status" | "move" | "delete" | "restore";
  itemIds: string[];
  payload:   | Record<string, never>
     | {
     to:   | {
        cellKey: string;
      }
        | {
        containerId: string;
      }
        | {
        inbox: true;
      };
   }
     | {
     status: "stored" | "lost" | "discarded" | "donated" | "wishlist";
   };
}, 
   requestId: string
): Promise<{
  failed: number;
  items: {
     code: string | null;
     index: number;
     itemId: string;
     message: string | null;
     ok: boolean;
     version: number | null;
  }[];
  requestId: string;
  succeeded: number;
  total: number;
}>;
```

批量物品操作（逐项独立事务，逐行结果；失败不吞行）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域。

##### request

批量请求（动作/物品/载荷）。

###### action

`"status"` \| `"move"` \| `"delete"` \| `"restore"` = `BulkItemAction`

操作类型。

###### itemIds

`string`[] = `...`

物品 id 列表（1–200）。

###### payload

  \| `Record`\<`string`, `never`\>
  \| \{
  `to`:   \| \{
     `cellKey`: `string`;
   \}
     \| \{
     `containerId`: `string`;
   \}
     \| \{
     `inbox`: `true`;
   \};
\}
  \| \{
  `status`: `"stored"` \| `"lost"` \| `"discarded"` \| `"donated"` \| `"wishlist"`;
\} = `...`

操作载荷：移动 / 状态 / 空。

##### requestId

`string`

请求标识（审计/行级 meta）。

#### Returns

`Promise`\<\{
  `failed`: `number`;
  `items`: \{
     `code`: `string` \| `null`;
     `index`: `number`;
     `itemId`: `string`;
     `message`: `string` \| `null`;
     `ok`: `boolean`;
     `version`: `number` \| `null`;
  \}[];
  `requestId`: `string`;
  `succeeded`: `number`;
  `total`: `number`;
\}\>

契约 `BulkItemsResponse`。

***

### getImportTemplate()

```ts
getImportTemplate(): {
  columns: {
     description: string;
     example: string;
     name: string;
     required: boolean;
  }[];
  encoding: "utf-8";
  maxBytes: number;
  maxRows: number;
  notes: string[];
  sampleCsv: string;
  version: number;
};
```

CSV 导入模板（物品侧列契约/样例/限制；上传由导入上传端点负责）。

#### Returns

契约 `ImportTemplateResponse`。

##### columns

```ts
columns: {
  description: string;
  example: string;
  name: string;
  required: boolean;
}[];
```

列定义（顺序即建议表头顺序）。

##### encoding

```ts
encoding: "utf-8";
```

编码（固定 UTF-8，允许 BOM）。

##### maxBytes

```ts
maxBytes: number;
```

单次最大字节数。

##### maxRows

```ts
maxRows: number;
```

单次最大数据行数（不含表头）。

##### notes

```ts
notes: string[];
```

使用说明（中文，如放置位置/分类标签自动创建规则）。

##### sampleCsv

```ts
sampleCsv: string;
```

可直接另存的样例 CSV 文本（含表头与一行示例）。

##### version

```ts
version: number;
```

模板版本（字段集合变化时递增）。

***

### list()

```ts
list(scope: ItemScope, query: AdminItemsListQuery): Promise<{
  hasMore: boolean;
  items: {
     categoryPath: string | null;
     cellKey: string | null;
     containerId: string | null;
     deletedAt: string | null;
     deletedBy:   | {
        displayName: string;
        id: string;
      }
        | null;
     id: string;
     inventory:   | {
        effectiveThreshold: number;
        itemId: string;
        low: boolean;
        lowThreshold: number | null;
        remaining: number;
        total: number;
        unit: string;
        updatedAt: string;
        version: number;
      }
        | null;
     isFavorite: boolean;
     model:   | {
        currentRevisionDigest: string | null;
        manifestUrl: string | null;
        modelId: string;
        modelName: string | null;
        overrides: {
           params?: Record<string, string | number | boolean>;
           primaryColor?: string;
           rotationY?: number;
           scale?: number;
        };
        resolvedStatus: "exact" | "unavailable";
        revisionDigest: string | null;
        scope: "family" | "system" | null;
        thumbUrl: string | null;
        unavailableReason:   | "model_missing"
           | "model_hidden"
           | "revision_missing"
           | "legacy_revision_unresolved"
           | "runtime_profile_mismatch"
           | "asset_missing"
           | null;
      }
        | null;
     name: string;
     photos: {
        fileId: string;
        height: number | null;
        id: string;
        isPrimary: boolean;
        sortOrder: number;
        thumbUrl: string;
        url: string;
        width: number | null;
     }[];
     purgeAt: string | null;
     quantity: number;
     status: "stored" | "lent" | "lost" | "discarded" | "donated" | "wishlist";
     unit: string;
     updatedAt: string;
     version: number;
  }[];
  nextCursor: string | null;
  total?: number;
}>;
```

物品表格列表（管理台；含 `total`）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域。

##### query

[`AdminItemsListQuery`](../interfaces/AdminItemsListQuery.md)

筛选/排序/游标。

#### Returns

`Promise`\<\{
  `hasMore`: `boolean`;
  `items`: \{
     `categoryPath`: `string` \| `null`;
     `cellKey`: `string` \| `null`;
     `containerId`: `string` \| `null`;
     `deletedAt`: `string` \| `null`;
     `deletedBy`:   \| \{
        `displayName`: `string`;
        `id`: `string`;
      \}
        \| `null`;
     `id`: `string`;
     `inventory`:   \| \{
        `effectiveThreshold`: `number`;
        `itemId`: `string`;
        `low`: `boolean`;
        `lowThreshold`: `number` \| `null`;
        `remaining`: `number`;
        `total`: `number`;
        `unit`: `string`;
        `updatedAt`: `string`;
        `version`: `number`;
      \}
        \| `null`;
     `isFavorite`: `boolean`;
     `model`:   \| \{
        `currentRevisionDigest`: `string` \| `null`;
        `manifestUrl`: `string` \| `null`;
        `modelId`: `string`;
        `modelName`: `string` \| `null`;
        `overrides`: \{
           `params?`: `Record`\<`string`, `string` \| `number` \| `boolean`\>;
           `primaryColor?`: `string`;
           `rotationY?`: `number`;
           `scale?`: `number`;
        \};
        `resolvedStatus`: `"exact"` \| `"unavailable"`;
        `revisionDigest`: `string` \| `null`;
        `scope`: `"family"` \| `"system"` \| `null`;
        `thumbUrl`: `string` \| `null`;
        `unavailableReason`:   \| `"model_missing"`
           \| `"model_hidden"`
           \| `"revision_missing"`
           \| `"legacy_revision_unresolved"`
           \| `"runtime_profile_mismatch"`
           \| `"asset_missing"`
           \| `null`;
      \}
        \| `null`;
     `name`: `string`;
     `photos`: \{
        `fileId`: `string`;
        `height`: `number` \| `null`;
        `id`: `string`;
        `isPrimary`: `boolean`;
        `sortOrder`: `number`;
        `thumbUrl`: `string`;
        `url`: `string`;
        `width`: `number` \| `null`;
     \}[];
     `purgeAt`: `string` \| `null`;
     `quantity`: `number`;
     `status`: `"stored"` \| `"lent"` \| `"lost"` \| `"discarded"` \| `"donated"` \| `"wishlist"`;
     `unit`: `string`;
     `updatedAt`: `string`;
     `version`: `number`;
  \}[];
  `nextCursor`: `string` \| `null`;
  `total?`: `number`;
\}\>

契约 `AdminItemsResponse`。

***

### previewImport()

```ts
previewImport(scope: ItemScope, fileId: string): Promise<{
  columns: string[];
  contentHash: string;
  diff: Record<string, unknown>;
  errors: {
     field: string;
     message: string;
     row: number;
  }[];
  invalidRows: number;
  mapping: {
     note: string | null;
     source: string;
     target: string | null;
  }[];
  rowCount: number;
  sampleRows: Record<string, string>[];
  validRows: number;
  warnings: {
     field: string;
     message: string;
     row: number;
  }[];
}>;
```

CSV 导入预览（dry-run：字段级错误 + 映射 + 差异摘要；不写业务数据）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域。

##### fileId

`string`

已上传 CSV 文件 id。

#### Returns

`Promise`\<\{
  `columns`: `string`[];
  `contentHash`: `string`;
  `diff`: `Record`\<`string`, `unknown`\>;
  `errors`: \{
     `field`: `string`;
     `message`: `string`;
     `row`: `number`;
  \}[];
  `invalidRows`: `number`;
  `mapping`: \{
     `note`: `string` \| `null`;
     `source`: `string`;
     `target`: `string` \| `null`;
  \}[];
  `rowCount`: `number`;
  `sampleRows`: `Record`\<`string`, `string`\>[];
  `validRows`: `number`;
  `warnings`: \{
     `field`: `string`;
     `message`: `string`;
     `row`: `number`;
  \}[];
\}\>

契约 `ImportPreviewResponse`。

#### Throws

import('./errors.js').AdminDomainError 文件不可读/类型/大小/格式非法（422）。

***

### rollbackImport()

```ts
rollbackImport(
   scope: ItemScope, 
   batchId: string, 
   requestId: string
): Promise<{
  batchId: string;
  items: {
     code: string | null;
     itemId: string;
     message: string | null;
     ok: boolean;
  }[];
  requestId: string;
  rolledBack: number;
  skipped: number;
  status: "rolled_back" | "partially_rolled_back";
  total: number;
}>;
```

按批次回滚导入：软删该批次创建且导入后未被修改的物品；幂等（已回滚批次重复调用返回当前状态）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域。

##### batchId

`string`

导入批次 id。

##### requestId

`string`

请求标识。

#### Returns

`Promise`\<\{
  `batchId`: `string`;
  `items`: \{
     `code`: `string` \| `null`;
     `itemId`: `string`;
     `message`: `string` \| `null`;
     `ok`: `boolean`;
  \}[];
  `requestId`: `string`;
  `rolledBack`: `number`;
  `skipped`: `number`;
  `status`: `"rolled_back"` \| `"partially_rolled_back"`;
  `total`: `number`;
\}\>

契约 `ImportRollbackResponse`（逐行结果）。

#### Throws

import('./errors.js').AdminDomainError 404 批次不存在/跨家庭。
