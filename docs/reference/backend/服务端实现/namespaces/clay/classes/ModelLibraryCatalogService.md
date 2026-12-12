# Class: ModelLibraryCatalogService

目录/详情/环境读服务。

## Constructors

### Constructor

```ts
new ModelLibraryCatalogService(deps: ModelLibraryServiceDeps): ModelLibraryCatalogService;
```

#### Parameters

##### deps

[`ModelLibraryServiceDeps`](../interfaces/ModelLibraryServiceDeps.md)

事务与端口依赖（读路径只用 uow）。

#### Returns

`ModelLibraryCatalogService`

## Methods

### canReadAsset()

```ts
canReadAsset(context: CommandContext, sha256Hex: string): Promise<boolean>;
```

判断资产是否可被当前执行者读取（资产字节端点授权）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### sha256Hex

`string`

内容 sha256。

#### Returns

`Promise`\<`boolean`\>

可见返回 true。

***

### catalog()

```ts
catalog(context: CommandContext, query: {
  category: string | null;
  cursor: string | null;
  limit: number;
  q: string | null;
  scope: "family" | "system" | null;
  tag: string | null;
}): Promise<{
  catalogVersion: number;
  page: {
     hasMore: boolean;
     items: {
        category: string | null;
        coverUrl: string | null;
        currentRevision: {
           contentDigest: string;
           measurements: Record<string, unknown>;
           previewUrls: string[];
           runtimeProfile: string;
        };
        description: string | null;
        id: string;
        name: string;
        publishedAt: string;
        scope: "family" | "system";
        tags: string[];
        updatedAt: string;
     }[];
     nextCursor: string | null;
     total?: number;
  };
}>;
```

目录读（系统目录与家庭目录共用同一投影；`scope` 只是过滤谓词）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### query

查询参数（游标为原始字符串）。

###### category

`string` \| `null`

###### cursor

`string` \| `null`

###### limit

`number`

###### q

`string` \| `null`

###### scope

`"family"` \| `"system"` \| `null`

###### tag

`string` \| `null`

#### Returns

`Promise`\<\{
  `catalogVersion`: `number`;
  `page`: \{
     `hasMore`: `boolean`;
     `items`: \{
        `category`: `string` \| `null`;
        `coverUrl`: `string` \| `null`;
        `currentRevision`: \{
           `contentDigest`: `string`;
           `measurements`: `Record`\<`string`, `unknown`\>;
           `previewUrls`: `string`[];
           `runtimeProfile`: `string`;
        \};
        `description`: `string` \| `null`;
        `id`: `string`;
        `name`: `string`;
        `publishedAt`: `string`;
        `scope`: `"family"` \| `"system"`;
        `tags`: `string`[];
        `updatedAt`: `string`;
     \}[];
     `nextCursor`: `string` \| `null`;
     `total?`: `number`;
  \};
\}\>

目录分页响应与目录版本（用于 ETag）。

***

### detail()

```ts
detail(context: CommandContext, modelId: string): Promise<{
  category: string | null;
  coverUrl: string | null;
  createdAt: string;
  currentRevision:   | {
     contentDigest: string;
     measurements: Record<string, unknown>;
     previews: {
        assetDigest: string;
        contentUrl: string;
        view: "hero" | "front" | "right" | "back" | "left";
     }[];
     publishedAt: string;
     runtimeProfile: string;
   }
     | null;
  description: string | null;
  id: string;
  manageable: boolean;
  name: string;
  scope: "family" | "system";
  tags: string[];
  updatedAt: string;
  version: number;
  workbenchSummary?: {
     activeRunCount: number;
     activeTargetCount: number;
     pendingReviewCount: number;
     revisionCount: number;
  };
}>;
```

模型详情（草稿仅管理者可见；管理者额外返回工作台摘要）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### modelId

`string`

模型 id。

#### Returns

`Promise`\<\{
  `category`: `string` \| `null`;
  `coverUrl`: `string` \| `null`;
  `createdAt`: `string`;
  `currentRevision`:   \| \{
     `contentDigest`: `string`;
     `measurements`: `Record`\<`string`, `unknown`\>;
     `previews`: \{
        `assetDigest`: `string`;
        `contentUrl`: `string`;
        `view`: `"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"`;
     \}[];
     `publishedAt`: `string`;
     `runtimeProfile`: `string`;
   \}
     \| `null`;
  `description`: `string` \| `null`;
  `id`: `string`;
  `manageable`: `boolean`;
  `name`: `string`;
  `scope`: `"family"` \| `"system"`;
  `tags`: `string`[];
  `updatedAt`: `string`;
  `version`: `number`;
  `workbenchSummary?`: \{
     `activeRunCount`: `number`;
     `activeTargetCount`: `number`;
     `pendingReviewCount`: `number`;
     `revisionCount`: `number`;
  \};
\}\>

详情。

***

### health()

```ts
health(context: CommandContext): Promise<{
  activeRuns: number;
  activeRuntimeProfile: string;
  assetMissingModels: number;
  catalogVersion: number;
  currentReleaseDigest: string | null;
  danglingBindings: number | null;
  draftModels: number;
  pendingRevisions: number;
  profileStaleModels: number;
  publishedModels: number;
}>;
```

健康视图（管理员只读；无数据 fail-closed，不把空值当作正常）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

#### Returns

`Promise`\<\{
  `activeRuns`: `number`;
  `activeRuntimeProfile`: `string`;
  `assetMissingModels`: `number`;
  `catalogVersion`: `number`;
  `currentReleaseDigest`: `string` \| `null`;
  `danglingBindings`: `number` \| `null`;
  `draftModels`: `number`;
  `pendingRevisions`: `number`;
  `profileStaleModels`: `number`;
  `publishedModels`: `number`;
\}\>

健康视图。

***

### references()

```ts
references(context: CommandContext, modelId: string): Promise<{
  activeRuns: number;
  activeTargets: number;
  bindings: number;
  modelId: string;
}>;
```

删除前置引用清单。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### modelId

`string`

模型 id。

#### Returns

`Promise`\<\{
  `activeRuns`: `number`;
  `activeTargets`: `number`;
  `bindings`: `number`;
  `modelId`: `string`;
\}\>

引用计数。

***

### revisions()

```ts
revisions(
   context: CommandContext, 
   modelId: string, 
   query: {
  cursor: string | null;
  limit: number;
  reviewStatus: "approved" | "rejected" | "pending" | null;
}
): Promise<{
  hasMore: boolean;
  items: {
     contentDigest: string;
     createdAt: string;
     published: boolean;
     reviewNote: string | null;
     reviewStatus: "approved" | "rejected" | "pending";
     runtimeProfile: string;
  }[];
  nextCursor: string | null;
  total?: number;
}>;
```

工作台 revision 列表（仅管理者；按审核状态过滤）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### modelId

`string`

模型 id。

##### query

查询参数（游标为原始字符串）。

###### cursor

`string` \| `null`

###### limit

`number`

###### reviewStatus

`"approved"` \| `"rejected"` \| `"pending"` \| `null`

#### Returns

`Promise`\<\{
  `hasMore`: `boolean`;
  `items`: \{
     `contentDigest`: `string`;
     `createdAt`: `string`;
     `published`: `boolean`;
     `reviewNote`: `string` \| `null`;
     `reviewStatus`: `"approved"` \| `"rejected"` \| `"pending"`;
     `runtimeProfile`: `string`;
  \}[];
  `nextCursor`: `string` \| `null`;
  `total?`: `number`;
\}\>

revision 分页响应。

***

### state()

```ts
state(context: CommandContext): Promise<{
  activeRuntimeProfile: string;
  catalogVersion: number;
  currentReleaseDigest: string | null;
  modelCounts: {
     family: number;
     system: number;
  };
  updatedAt: string;
}>;
```

环境级状态视图（管理员）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

#### Returns

`Promise`\<\{
  `activeRuntimeProfile`: `string`;
  `catalogVersion`: `number`;
  `currentReleaseDigest`: `string` \| `null`;
  `modelCounts`: \{
     `family`: `number`;
     `system`: `number`;
  \};
  `updatedAt`: `string`;
\}\>

状态视图。
