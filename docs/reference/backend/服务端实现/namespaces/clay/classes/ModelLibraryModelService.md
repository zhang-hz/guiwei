# Class: ModelLibraryModelService

Model/Revision 命令服务。

## Constructors

### Constructor

```ts
new ModelLibraryModelService(deps: ModelLibraryServiceDeps): ModelLibraryModelService;
```

#### Parameters

##### deps

[`ModelLibraryServiceDeps`](../interfaces/ModelLibraryServiceDeps.md)

事务、端口与时钟。

#### Returns

`ModelLibraryModelService`

## Methods

### createModel()

```ts
createModel(context: CommandContext, input: {
  category?: string | null;
  coverAssetDigest?: string | null;
  description?: string | null;
  name: string;
  scope: "family" | "system";
  tags?: string[];
}): Promise<{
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

创建草稿模型（家庭作用域从会话取 family_id；系统作用域仅管理员）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### input

创建请求。

###### category?

`string` \| `null` = `...`

分类（≤64 字符）。

###### coverAssetDigest?

`string` \| `null` = `...`

封面资产摘要；为空时目录使用当前 revision hero。

###### description?

`string` \| `null` = `...`

简介（≤2000 字符）。

###### name

`string` = `...`

展示名（1–80 字符）。

###### scope

`"family"` \| `"system"` = `ModelLibraryScope`

作用域。

###### tags?

`string`[] = `...`

标签（≤20 个、每个 ≤32 字符）。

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

模型详情（草稿）。

#### Throws

import('./errors.js').ModelLibraryError 403/422。

***

### deleteModel()

```ts
deleteModel(
   context: CommandContext, 
   modelId: string, 
   expectedVersion: number
): Promise<void>;
```

硬删除模型（引用守卫：绑定/未终结 target/活跃 run 任一非零即 409 `MODEL_IN_USE`）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### modelId

`string`

模型 id。

##### expectedVersion

`number`

`If-Match` 期望版本。

#### Returns

`Promise`\<`void`\>

#### Throws

import('./errors.js').ModelLibraryError 403/404/409。

***

### failRun()

```ts
failRun(context: CommandContext, input: {
  cancelled: boolean;
  errorCode: string | null;
  errorSummary: string | null;
  runId: string;
}): Promise<void>;
```

端口回调：run 失败/取消（按 runId 幂等；已终态不改）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### input

run id、终态、错误码与脱敏摘要。

###### cancelled

`boolean`

###### errorCode

`string` \| `null`

###### errorSummary

`string` \| `null`

###### runId

`string`

#### Returns

`Promise`\<`void`\>

***

### getManifest()

```ts
getManifest(
   context: CommandContext, 
   modelId: string, 
   contentDigest: string
): Promise<{
  contentDigest: string;
  evidence: {
     assetDigests: string[];
     evaluation: Record<string, unknown>;
  };
  ir: {
     assetDigest: string;
     contentUrl: string;
     mime: string;
     sizeBytes: number;
  };
  measurements: Record<string, unknown>;
  modelId: string;
  previews: {
     assetDigest: string;
     contentUrl: string;
     view: "hero" | "front" | "right" | "back" | "left";
  }[];
  published: boolean;
  review?: {
     note: string | null;
     reviewedAt: string | null;
     reviewedBy: string | null;
     status: "approved" | "rejected" | "pending";
  };
  runtimeProfile: string;
  versionVector: Record<string, unknown>;
}>;
```

读取 revision manifest（可见性：当前 revision 对所有可见成员；其他 revision 仅管理者）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### modelId

`string`

模型 id。

##### contentDigest

`string`

revision 摘要。

#### Returns

`Promise`\<\{
  `contentDigest`: `string`;
  `evidence`: \{
     `assetDigests`: `string`[];
     `evaluation`: `Record`\<`string`, `unknown`\>;
  \};
  `ir`: \{
     `assetDigest`: `string`;
     `contentUrl`: `string`;
     `mime`: `string`;
     `sizeBytes`: `number`;
  \};
  `measurements`: `Record`\<`string`, `unknown`\>;
  `modelId`: `string`;
  `previews`: \{
     `assetDigest`: `string`;
     `contentUrl`: `string`;
     `view`: `"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"`;
  \}[];
  `published`: `boolean`;
  `review?`: \{
     `note`: `string` \| `null`;
     `reviewedAt`: `string` \| `null`;
     `reviewedBy`: `string` \| `null`;
     `status`: `"approved"` \| `"rejected"` \| `"pending"`;
  \};
  `runtimeProfile`: `string`;
  `versionVector`: `Record`\<`string`, `unknown`\>;
\}\>

manifest。

***

### markRunRunning()

```ts
markRunRunning(context: CommandContext, runId: string): Promise<void>;
```

端口回调：标记 run 开始执行（按 runId 幂等；已终态不改）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### runId

`string`

run id。

#### Returns

`Promise`\<`void`\>

***

### previewConfirm()

```ts
previewConfirm(
   context: CommandContext, 
   modelId: string, 
   input: {
  contentDigest: string;
  instance?: Record<string, unknown>;
}, 
   expectedVersion: number
): Promise<{
  boundItemId: string | null;
  contentDigest: string;
  model: {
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
  };
}>;
```

家庭预览确认：同事务批准 revision + 设置 current 指针 + 绑定 target 关联物品 + target done。

仅家庭作用域；系统模型使用 review + publish 分离命令。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### modelId

`string`

模型 id。

##### input

预览确认请求。

###### contentDigest

`string` = `ModelAssetDigest`

要确认的 revision 内容摘要。

###### instance?

`Record`\<`string`, `unknown`\> = `...`

物品实例参数（展示尺寸/颜色覆盖等，物品域定义）；缺省保留原值。

##### expectedVersion

`number`

`If-Match` 期望版本。

#### Returns

`Promise`\<\{
  `boundItemId`: `string` \| `null`;
  `contentDigest`: `string`;
  `model`: \{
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
  \};
\}\>

模型详情与绑定摘要。

#### Throws

import('./errors.js').ModelLibraryError 403/404/409/422。

***

### promote()

```ts
promote(
   context: CommandContext, 
   modelId: string, 
   expectedVersion: number
): Promise<{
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

家庭 → 系统作用域原地提升（不复制模型/revision，不移动当前指针）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### modelId

`string`

模型 id。

##### expectedVersion

`number`

`If-Match` 期望版本。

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

提升后的模型详情（system）。

#### Throws

import('./errors.js').ModelLibraryError 403/404/409。

***

### publish()

```ts
publish(
   context: CommandContext, 
   modelId: string, 
   contentDigest: string, 
   expectedVersion: number
): Promise<{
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

发布系统/家庭模型（设置当前指针；不迁移既有绑定）。

同一 revision 重复发布是 no-op；发布门禁不满足 409 `MODEL_REVISION_NOT_PUBLISHABLE`。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### modelId

`string`

模型 id。

##### contentDigest

`string`

目标 revision。

##### expectedVersion

`number`

`If-Match` 期望版本。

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

发布后的模型详情。

#### Throws

import('./errors.js').ModelLibraryError 403/404/409/422。

***

### registerCandidate()

```ts
registerCandidate(context: CommandContext, candidate: ModelCandidateRegistration): Promise<{
  created: boolean;
  revision: ModelRevisionRow;
}>;
```

端口回调：登记候选 revision（摘要幂等；校验内容身份、RuntimeProfile 与资产存在）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文（内部调用者；不再做用户权限判定）。

##### candidate

[`ModelCandidateRegistration`](../interfaces/ModelCandidateRegistration.md)

候选内容（端口一次提交完整）。

#### Returns

`Promise`\<\{
  `created`: `boolean`;
  `revision`: [`ModelRevisionRow`](../interfaces/ModelRevisionRow.md);
\}\>

登记的 revision manifest。

#### Throws

import('./errors.js').ModelLibraryError 422/409。

***

### reviewRevision()

```ts
reviewRevision(
   context: CommandContext, 
   modelId: string, 
   contentDigest: string, 
   input: {
  decision: "approved" | "rejected";
  expectedReviewStatus: "approved" | "rejected" | "pending";
  note?: string | null;
}
): Promise<{
  contentDigest: string;
  evidence: {
     assetDigests: string[];
     evaluation: Record<string, unknown>;
  };
  ir: {
     assetDigest: string;
     contentUrl: string;
     mime: string;
     sizeBytes: number;
  };
  measurements: Record<string, unknown>;
  modelId: string;
  previews: {
     assetDigest: string;
     contentUrl: string;
     view: "hero" | "front" | "right" | "back" | "left";
  }[];
  published: boolean;
  review?: {
     note: string | null;
     reviewedAt: string | null;
     reviewedBy: string | null;
     status: "approved" | "rejected" | "pending";
  };
  runtimeProfile: string;
  versionVector: Record<string, unknown>;
}>;
```

审核 revision（期望状态前置；同决定重复提交 no-op；系统/家庭按模型作用域授权）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### modelId

`string`

模型 id。

##### contentDigest

`string`

revision 内容摘要。

##### input

审核请求。

###### decision

`"approved"` \| `"rejected"` = `...`

审核决定。

###### expectedReviewStatus

`"approved"` \| `"rejected"` \| `"pending"` = `ModelReviewStatus`

期望的当前审核状态；不匹配返回 409 `MODEL_REVIEW_CONFLICT`。

###### note?

`string` \| `null` = `...`

审核备注（≤2000 字符）。

#### Returns

`Promise`\<\{
  `contentDigest`: `string`;
  `evidence`: \{
     `assetDigests`: `string`[];
     `evaluation`: `Record`\<`string`, `unknown`\>;
  \};
  `ir`: \{
     `assetDigest`: `string`;
     `contentUrl`: `string`;
     `mime`: `string`;
     `sizeBytes`: `number`;
  \};
  `measurements`: `Record`\<`string`, `unknown`\>;
  `modelId`: `string`;
  `previews`: \{
     `assetDigest`: `string`;
     `contentUrl`: `string`;
     `view`: `"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"`;
  \}[];
  `published`: `boolean`;
  `review?`: \{
     `note`: `string` \| `null`;
     `reviewedAt`: `string` \| `null`;
     `reviewedBy`: `string` \| `null`;
     `status`: `"approved"` \| `"rejected"` \| `"pending"`;
  \};
  `runtimeProfile`: `string`;
  `versionVector`: `Record`\<`string`, `unknown`\>;
\}\>

审核后的 manifest（含审核当前状态）。

#### Throws

import('./errors.js').ModelLibraryError 403/404/409/422。

***

### updateMetadata()

```ts
updateMetadata(
   context: CommandContext, 
   modelId: string, 
   expectedVersion: number, 
   patch: {
  category?: string | null;
  coverAssetDigest?: string | null;
  description?: string | null;
  name?: string;
  tags?: string[];
}
): Promise<{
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

更新公开元数据（`library_state` 行锁 + 模型行锁；推进目录版本）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

##### modelId

`string`

模型 id。

##### expectedVersion

`number`

`If-Match` 期望版本。

##### patch

元数据补丁。

###### category?

`string` \| `null` = `...`

分类。

###### coverAssetDigest?

`string` \| `null` = `...`

封面资产摘要。

###### description?

`string` \| `null` = `...`

简介。

###### name?

`string` = `...`

展示名。

###### tags?

`string`[] = `...`

标签。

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

更新后的模型详情。

#### Throws

import('./errors.js').ModelLibraryError 403/404/409。
