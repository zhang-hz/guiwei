# Interface: ModelLibraryErrorExtension

模型库 Problem 扩展字段（与 API 错误处理器共享形状）。

## Properties

### conflicts?

```ts
readonly conflicts?: readonly {
  detail: string;
  itemId?: string;
  kind: string;
  modelId?: string;
}[];
```

MODEL_RELEASE_CONFLICT 的冲突清单。

***

### current?

```ts
readonly current?: unknown;
```

409 CONFLICT 的当前资源摘要。

***

### currentVersion?

```ts
readonly currentVersion?: number;
```

409 CONFLICT 的当前实体版本。

***

### errors?

```ts
readonly errors?: readonly {
  message: string;
  path: string;
}[];
```

字段级错误（VALIDATION_FAILED/领域 422）。

***

### gaps?

```ts
readonly gaps?: readonly {
  detail: string;
  fromDigest?: string;
  itemId?: string;
  kind: string;
  modelId?: string;
}[];
```

MODEL_REVISION_NOT_PUBLISHABLE 导出缺口与 preflight 缺口清单。

***

### references?

```ts
readonly references?: {
  activeRuns: number;
  activeTargets: number;
  bindings: number;
};
```

MODEL_IN_USE 的引用计数。

#### activeRuns

```ts
readonly activeRuns: number;
```

#### activeTargets

```ts
readonly activeTargets: number;
```

#### bindings

```ts
readonly bindings: number;
```
