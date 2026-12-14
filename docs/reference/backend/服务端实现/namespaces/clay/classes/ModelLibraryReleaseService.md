# Class: ModelLibraryReleaseService

模型库发行链服务（无状态；每个命令自行开启事务）。

## Constructors

### Constructor

```ts
new ModelLibraryReleaseService(deps: ModelLibraryServiceDeps): ModelLibraryReleaseService;
```

#### Parameters

##### deps

[`ModelLibraryServiceDeps`](../interfaces/ModelLibraryServiceDeps.md)

事务边界、端口与时钟。

#### Returns

`ModelLibraryReleaseService`

## Methods

### applyImport()

```ts
applyImport(context: CommandContext, input: {
  manifest: {
     assets: {
        digest: string;
        mime: string;
        sizeBytes: number;
     }[];
     exportedAt: string;
     formatVersion: 1;
     manifestDigest: string;
     models: {
        currentRevision: {
           assets: {
              digest: string;
              mime: string;
              ordinal: number;
              role:   | "preview_hero"
                 | "preview_front"
                 | "preview_right"
                 | "preview_back"
                 | "preview_left"
                 | "cover"
                 | "evidence"
                 | "ir";
              sizeBytes: number;
           }[];
           contentDigest: string;
           evaluation: Record<string, unknown>;
           irAssetDigest: string;
           measurements: Record<string, unknown>;
           runtimeProfile: string;
           versionVector: Record<string, unknown>;
        };
        id: string;
        metadata: {
           category: string | null;
           coverAssetDigest: string | null;
           description: string | null;
           name: string;
           tags: string[];
        };
        publishedAt: string;
     }[];
     runtimeProfile: string;
  };
  planDigest: string;
}): Promise<{
  applied: boolean;
  manifestDigest: string;
}>;
```

导入应用：全局写锁 + 单事务全量替换；no-op 不写数据。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文（管理员快照）。

##### input

发行物与预演计划摘要。

###### manifest

\{
  `assets`: \{
     `digest`: `string`;
     `mime`: `string`;
     `sizeBytes`: `number`;
  \}[];
  `exportedAt`: `string`;
  `formatVersion`: `1`;
  `manifestDigest`: `string`;
  `models`: \{
     `currentRevision`: \{
        `assets`: \{
           `digest`: `string`;
           `mime`: `string`;
           `ordinal`: `number`;
           `role`:   \| `"preview_hero"`
              \| `"preview_front"`
              \| `"preview_right"`
              \| `"preview_back"`
              \| `"preview_left"`
              \| `"cover"`
              \| `"evidence"`
              \| `"ir"`;
           `sizeBytes`: `number`;
        \}[];
        `contentDigest`: `string`;
        `evaluation`: `Record`\<`string`, `unknown`\>;
        `irAssetDigest`: `string`;
        `measurements`: `Record`\<`string`, `unknown`\>;
        `runtimeProfile`: `string`;
        `versionVector`: `Record`\<`string`, `unknown`\>;
     \};
     `id`: `string`;
     `metadata`: \{
        `category`: `string` \| `null`;
        `coverAssetDigest`: `string` \| `null`;
        `description`: `string` \| `null`;
        `name`: `string`;
        `tags`: `string`[];
     \};
     `publishedAt`: `string`;
  \}[];
  `runtimeProfile`: `string`;
\}

###### manifest.assets

\{
  `digest`: `string`;
  `mime`: `string`;
  `sizeBytes`: `number`;
\}[] = `...`

全量资产清单，按 `digest` 升序且同一摘要只列一次。

###### manifest.exportedAt

`string` = `Timestamp`

导出时间（不参与摘要）。

###### manifest.formatVersion

`1` = `ModelReleaseFormatVersion`

格式版本。

###### manifest.manifestDigest

`string` = `ModelAssetDigest`

发行物摘要（规范化摘要）。

###### manifest.models

\{
  `currentRevision`: \{
     `assets`: \{
        `digest`: `string`;
        `mime`: `string`;
        `ordinal`: `number`;
        `role`:   \| `"preview_hero"`
           \| `"preview_front"`
           \| `"preview_right"`
           \| `"preview_back"`
           \| `"preview_left"`
           \| `"cover"`
           \| `"evidence"`
           \| `"ir"`;
        `sizeBytes`: `number`;
     \}[];
     `contentDigest`: `string`;
     `evaluation`: `Record`\<`string`, `unknown`\>;
     `irAssetDigest`: `string`;
     `measurements`: `Record`\<`string`, `unknown`\>;
     `runtimeProfile`: `string`;
     `versionVector`: `Record`\<`string`, `unknown`\>;
  \};
  `id`: `string`;
  `metadata`: \{
     `category`: `string` \| `null`;
     `coverAssetDigest`: `string` \| `null`;
     `description`: `string` \| `null`;
     `name`: `string`;
     `tags`: `string`[];
  \};
  `publishedAt`: `string`;
\}[] = `...`

系统模型当前集，按 `id` 升序。

###### manifest.runtimeProfile

`string` = `...`

导出环境的当前 RuntimeProfile。

###### planDigest

`string`

#### Returns

`Promise`\<\{
  `applied`: `boolean`;
  `manifestDigest`: `string`;
\}\>

`{applied, manifestDigest}`。

#### Throws

import('./errors.js').ModelLibraryError 计划过期 409、冲突 409、发行物非法 422。

***

### export()

```ts
export(context: CommandContext): Promise<{
  manifest: {
     assets: {
        digest: string;
        mime: string;
        sizeBytes: number;
     }[];
     exportedAt: string;
     formatVersion: 1;
     manifestDigest: string;
     models: {
        currentRevision: {
           assets: {
              digest: string;
              mime: string;
              ordinal: number;
              role:   | "preview_hero"
                 | "preview_front"
                 | "preview_right"
                 | "preview_back"
                 | "preview_left"
                 | "cover"
                 | "evidence"
                 | "ir";
              sizeBytes: number;
           }[];
           contentDigest: string;
           evaluation: Record<string, unknown>;
           irAssetDigest: string;
           measurements: Record<string, unknown>;
           runtimeProfile: string;
           versionVector: Record<string, unknown>;
        };
        id: string;
        metadata: {
           category: string | null;
           coverAssetDigest: string | null;
           description: string | null;
           name: string;
           tags: string[];
        };
        publishedAt: string;
     }[];
     runtimeProfile: string;
  };
  manifestDigest: string;
}>;
```

导出全部已发布系统模型当前集为发行物（只读一致事务；任何缺口整体失败）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文（管理员快照）。

#### Returns

`Promise`\<\{
  `manifest`: \{
     `assets`: \{
        `digest`: `string`;
        `mime`: `string`;
        `sizeBytes`: `number`;
     \}[];
     `exportedAt`: `string`;
     `formatVersion`: `1`;
     `manifestDigest`: `string`;
     `models`: \{
        `currentRevision`: \{
           `assets`: \{
              `digest`: `string`;
              `mime`: `string`;
              `ordinal`: `number`;
              `role`:   \| `"preview_hero"`
                 \| `"preview_front"`
                 \| `"preview_right"`
                 \| `"preview_back"`
                 \| `"preview_left"`
                 \| `"cover"`
                 \| `"evidence"`
                 \| `"ir"`;
              `sizeBytes`: `number`;
           \}[];
           `contentDigest`: `string`;
           `evaluation`: `Record`\<`string`, `unknown`\>;
           `irAssetDigest`: `string`;
           `measurements`: `Record`\<`string`, `unknown`\>;
           `runtimeProfile`: `string`;
           `versionVector`: `Record`\<`string`, `unknown`\>;
        \};
        `id`: `string`;
        `metadata`: \{
           `category`: `string` \| `null`;
           `coverAssetDigest`: `string` \| `null`;
           `description`: `string` \| `null`;
           `name`: `string`;
           `tags`: `string`[];
        \};
        `publishedAt`: `string`;
     \}[];
     `runtimeProfile`: `string`;
  \};
  `manifestDigest`: `string`;
\}\>

发行物与摘要。

#### Throws

import('./errors.js').ModelLibraryError 前置不满足 409（附缺口清单）。

***

### previewImport()

```ts
previewImport(context: CommandContext, manifest: {
  assets: {
     digest: string;
     mime: string;
     sizeBytes: number;
  }[];
  exportedAt: string;
  formatVersion: 1;
  manifestDigest: string;
  models: {
     currentRevision: {
        assets: {
           digest: string;
           mime: string;
           ordinal: number;
           role:   | "preview_hero"
              | "preview_front"
              | "preview_right"
              | "preview_back"
              | "preview_left"
              | "cover"
              | "evidence"
              | "ir";
           sizeBytes: number;
        }[];
        contentDigest: string;
        evaluation: Record<string, unknown>;
        irAssetDigest: string;
        measurements: Record<string, unknown>;
        runtimeProfile: string;
        versionVector: Record<string, unknown>;
     };
     id: string;
     metadata: {
        category: string | null;
        coverAssetDigest: string | null;
        description: string | null;
        name: string;
        tags: string[];
     };
     publishedAt: string;
  }[];
  runtimeProfile: string;
}): Promise<{
  action: "noop" | "apply";
  conflicts: {
     detail: string;
     itemId?: string;
     kind:   | "asset_missing"
        | "family_scope_collision"
        | "bound_model_removal"
        | "active_workbench_removal"
        | "invalid_revision"
        | "duplicate_id"
        | "asset_checksum_mismatch";
     modelId?: string;
  }[];
  create: {
     bindings?: number;
     currentRevisionDigest: string | null;
     id: string;
     name: string;
  }[];
  manifestDigest: string;
  planDigest: string;
  remove: {
     bindings?: number;
     currentRevisionDigest: string | null;
     id: string;
     name: string;
  }[];
  runtimeProfile: string;
  update: {
     bindings?: number;
     currentRevisionDigest: string | null;
     id: string;
     name: string;
  }[];
}>;
```

导入预演（只读）：计算差异、冲突与计划摘要。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文（管理员快照）。

##### manifest

待导入发行物。

###### assets

\{
  `digest`: `string`;
  `mime`: `string`;
  `sizeBytes`: `number`;
\}[] = `...`

全量资产清单，按 `digest` 升序且同一摘要只列一次。

###### exportedAt

`string` = `Timestamp`

导出时间（不参与摘要）。

###### formatVersion

`1` = `ModelReleaseFormatVersion`

格式版本。

###### manifestDigest

`string` = `ModelAssetDigest`

发行物摘要（规范化摘要）。

###### models

\{
  `currentRevision`: \{
     `assets`: \{
        `digest`: `string`;
        `mime`: `string`;
        `ordinal`: `number`;
        `role`:   \| `"preview_hero"`
           \| `"preview_front"`
           \| `"preview_right"`
           \| `"preview_back"`
           \| `"preview_left"`
           \| `"cover"`
           \| `"evidence"`
           \| `"ir"`;
        `sizeBytes`: `number`;
     \}[];
     `contentDigest`: `string`;
     `evaluation`: `Record`\<`string`, `unknown`\>;
     `irAssetDigest`: `string`;
     `measurements`: `Record`\<`string`, `unknown`\>;
     `runtimeProfile`: `string`;
     `versionVector`: `Record`\<`string`, `unknown`\>;
  \};
  `id`: `string`;
  `metadata`: \{
     `category`: `string` \| `null`;
     `coverAssetDigest`: `string` \| `null`;
     `description`: `string` \| `null`;
     `name`: `string`;
     `tags`: `string`[];
  \};
  `publishedAt`: `string`;
\}[] = `...`

系统模型当前集，按 `id` 升序。

###### runtimeProfile

`string` = `...`

导出环境的当前 RuntimeProfile。

#### Returns

`Promise`\<\{
  `action`: `"noop"` \| `"apply"`;
  `conflicts`: \{
     `detail`: `string`;
     `itemId?`: `string`;
     `kind`:   \| `"asset_missing"`
        \| `"family_scope_collision"`
        \| `"bound_model_removal"`
        \| `"active_workbench_removal"`
        \| `"invalid_revision"`
        \| `"duplicate_id"`
        \| `"asset_checksum_mismatch"`;
     `modelId?`: `string`;
  \}[];
  `create`: \{
     `bindings?`: `number`;
     `currentRevisionDigest`: `string` \| `null`;
     `id`: `string`;
     `name`: `string`;
  \}[];
  `manifestDigest`: `string`;
  `planDigest`: `string`;
  `remove`: \{
     `bindings?`: `number`;
     `currentRevisionDigest`: `string` \| `null`;
     `id`: `string`;
     `name`: `string`;
  \}[];
  `runtimeProfile`: `string`;
  `update`: \{
     `bindings?`: `number`;
     `currentRevisionDigest`: `string` \| `null`;
     `id`: `string`;
     `name`: `string`;
  \}[];
\}\>

导入计划视图。

#### Throws

import('./errors.js').ModelLibraryError 发行物非法 422。

***

### stageAsset()

```ts
stageAsset(context: CommandContext, input: {
  bytes: Buffer;
  mime: string;
  sha256Hex: string;
}): Promise<{
  digest: string;
  mime: string;
  sizeBytes: number;
}>;
```

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

##### input

###### bytes

`Buffer`

###### mime

`string`

###### sha256Hex

`string`

#### Returns

`Promise`\<\{
  `digest`: `string`;
  `mime`: `string`;
  `sizeBytes`: `number`;
\}\>

***

### status()

```ts
status(context: CommandContext): Promise<ModelReleaseStatus>;
```

只读发行链状态（CLI `status`）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文（管理员快照）。

#### Returns

`Promise`\<[`ModelReleaseStatus`](../interfaces/ModelReleaseStatus.md)\>

环境状态与计数。

#### Throws

import('./errors.js').ModelLibraryError 非管理员 403，状态未初始化 503。

***

### uploadPackage()

```ts
uploadPackage(context: CommandContext, input: {
  bytes: Buffer;
}): Promise<{
  manifest: {
     assets: {
        digest: string;
        mime: string;
        sizeBytes: number;
     }[];
     exportedAt: string;
     formatVersion: 1;
     manifestDigest: string;
     models: {
        currentRevision: {
           assets: {
              digest: string;
              mime: string;
              ordinal: number;
              role:   | "preview_hero"
                 | "preview_front"
                 | "preview_right"
                 | "preview_back"
                 | "preview_left"
                 | "cover"
                 | "evidence"
                 | "ir";
              sizeBytes: number;
           }[];
           contentDigest: string;
           evaluation: Record<string, unknown>;
           irAssetDigest: string;
           measurements: Record<string, unknown>;
           runtimeProfile: string;
           versionVector: Record<string, unknown>;
        };
        id: string;
        metadata: {
           category: string | null;
           coverAssetDigest: string | null;
           description: string | null;
           name: string;
           tags: string[];
        };
        publishedAt: string;
     }[];
     runtimeProfile: string;
  };
  manifestDigest: string;
  stagedAssets: number;
}>;
```

整包上传：解析发行物 ZIP、暂存全部资产并返回清单（不写模型/目录）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文（管理员快照）。

##### input

###### bytes

`Buffer`

发行物 ZIP 原始字节。

#### Returns

`Promise`\<\{
  `manifest`: \{
     `assets`: \{
        `digest`: `string`;
        `mime`: `string`;
        `sizeBytes`: `number`;
     \}[];
     `exportedAt`: `string`;
     `formatVersion`: `1`;
     `manifestDigest`: `string`;
     `models`: \{
        `currentRevision`: \{
           `assets`: \{
              `digest`: `string`;
              `mime`: `string`;
              `ordinal`: `number`;
              `role`:   \| `"preview_hero"`
                 \| `"preview_front"`
                 \| `"preview_right"`
                 \| `"preview_back"`
                 \| `"preview_left"`
                 \| `"cover"`
                 \| `"evidence"`
                 \| `"ir"`;
              `sizeBytes`: `number`;
           \}[];
           `contentDigest`: `string`;
           `evaluation`: `Record`\<`string`, `unknown`\>;
           `irAssetDigest`: `string`;
           `measurements`: `Record`\<`string`, `unknown`\>;
           `runtimeProfile`: `string`;
           `versionVector`: `Record`\<`string`, `unknown`\>;
        \};
        `id`: `string`;
        `metadata`: \{
           `category`: `string` \| `null`;
           `coverAssetDigest`: `string` \| `null`;
           `description`: `string` \| `null`;
           `name`: `string`;
           `tags`: `string`[];
        \};
        `publishedAt`: `string`;
     \}[];
     `runtimeProfile`: `string`;
  \};
  `manifestDigest`: `string`;
  `stagedAssets`: `number`;
\}\>

发行物清单、摘要与已暂存资产数。

#### Throws

import('./errors.js').ModelLibraryError 包非法 422；资产摘要不符 422。
