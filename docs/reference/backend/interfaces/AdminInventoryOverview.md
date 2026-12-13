# Interface: AdminInventoryOverview

管理台概览（风险计数 + Top 列表）。

## Properties

### counts

```ts
readonly counts: {
  expiring: number;
  lowStock: number;
};
```

#### expiring

```ts
readonly expiring: number;
```

#### lowStock

```ts
readonly lowStock: number;
```

***

### expiring

```ts
readonly expiring: readonly {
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
```

***

### lowStock

```ts
readonly lowStock: readonly {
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
```
