# Class: AdminService

管理台服务。

## Constructors

### Constructor

```ts
new AdminService(options: AdminServiceOptions): AdminService;
```

#### Parameters

##### options

[`AdminServiceOptions`](../interfaces/AdminServiceOptions.md)

事务、媒体配额/存储与时钟。

#### Returns

`AdminService`

## Methods

### audit()

```ts
audit(familyId: string, query: AdminAuditQueryInput): Promise<{
  hasMore: boolean;
  items: {
     action: string;
     actorName: string | null;
     createdAt: string;
     entityId: string | null;
     entityType: string | null;
     failureCode: string | null;
     id: string;
     requestId: string | null;
     result: "success" | "failure";
     summary: Record<string, unknown>;
  }[];
  nextCursor: string | null;
  total?: number;
}>;
```

审计查询（P1 边界只读；游标分页）。

#### Parameters

##### familyId

`string`

家庭 id。

##### query

[`AdminAuditQueryInput`](../interfaces/AdminAuditQueryInput.md)

动作/操作者筛选与游标。

#### Returns

`Promise`\<\{
  `hasMore`: `boolean`;
  `items`: \{
     `action`: `string`;
     `actorName`: `string` \| `null`;
     `createdAt`: `string`;
     `entityId`: `string` \| `null`;
     `entityType`: `string` \| `null`;
     `failureCode`: `string` \| `null`;
     `id`: `string`;
     `requestId`: `string` \| `null`;
     `result`: `"success"` \| `"failure"`;
     `summary`: `Record`\<`string`, `unknown`\>;
  \}[];
  `nextCursor`: `string` \| `null`;
  `total?`: `number`;
\}\>

契约 `AdminAuditResponse`。

#### Throws

import('./errors.js').AdminDomainError 游标非法（400 INVALID_CURSOR）。

***

### stats()

```ts
stats(scope: ItemScope): Promise<{
  byCategory: {
     category: string;
     count: number;
  }[];
  byRoom: {
     cabinetCount: number;
     itemCount: number;
     roomId: string;
     roomName: string;
  }[];
  counts: {
     cabinets: number;
     expiring: number;
     inboxContainers: number;
     inboxItems: number;
     items: number;
     lowStock: number;
     rooms: number;
  };
  expiring: {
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
  lowStock: {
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
  model: {
     byStatus: Record<string, number>;
     coverage: number | null;
     entries: number;
     modelsByScopeStatus?: Record<string, number>;
     placeholderRate: number;
     revisionsByStatus?: Record<string, number>;
     systemModels?: number;
  };
  storage: {
     diskUsedRatio: number;
     fileCount: number;
     mediaBytes: number;
  };
  updatedAt: string;
}>;
```

管理台统计。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域（库存风险摘要需要成员上下文）。

#### Returns

`Promise`\<\{
  `byCategory`: \{
     `category`: `string`;
     `count`: `number`;
  \}[];
  `byRoom`: \{
     `cabinetCount`: `number`;
     `itemCount`: `number`;
     `roomId`: `string`;
     `roomName`: `string`;
  \}[];
  `counts`: \{
     `cabinets`: `number`;
     `expiring`: `number`;
     `inboxContainers`: `number`;
     `inboxItems`: `number`;
     `items`: `number`;
     `lowStock`: `number`;
     `rooms`: `number`;
  \};
  `expiring`: \{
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
  `lowStock`: \{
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
  `model`: \{
     `byStatus`: `Record`\<`string`, `number`\>;
     `coverage`: `number` \| `null`;
     `entries`: `number`;
     `modelsByScopeStatus?`: `Record`\<`string`, `number`\>;
     `placeholderRate`: `number`;
     `revisionsByStatus?`: `Record`\<`string`, `number`\>;
     `systemModels?`: `number`;
  \};
  `storage`: \{
     `diskUsedRatio`: `number`;
     `fileCount`: `number`;
     `mediaBytes`: `number`;
  \};
  `updatedAt`: `string`;
\}\>

契约 `AdminStatsResponse`。

***

### storage()

```ts
storage(familyId: string): Promise<{
  diskUsedRatio: number;
  exportBytes: number;
  fileCount: number;
  mediaBytes: number;
  mediaQuotaBytes: number;
}>;
```

存储统计（只读）。

#### Parameters

##### familyId

`string`

家庭 id。

#### Returns

`Promise`\<\{
  `diskUsedRatio`: `number`;
  `exportBytes`: `number`;
  `fileCount`: `number`;
  `mediaBytes`: `number`;
  `mediaQuotaBytes`: `number`;
\}\>

契约 `StorageStatsResponse`。
