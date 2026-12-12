# Interface: ModelReleaseStatus

发行链只读状态（CLI status；HTTP 状态端点返回 ModelLibraryStateView）。

## Properties

### activeRuntimeProfile

```ts
readonly activeRuntimeProfile: string;
```

当前 RuntimeProfile。

***

### catalogVersion

```ts
readonly catalogVersion: number;
```

目录版本。

***

### currentReleaseDigest

```ts
readonly currentReleaseDigest: string | null;
```

最近成功导入的发行物摘要。

***

### familyModels

```ts
readonly familyModels: number;
```

家庭作用域模型数。

***

### publishedSystemModels

```ts
readonly publishedSystemModels: number;
```

已发布系统模型数（进入发行物的模型）。

***

### systemModels

```ts
readonly systemModels: number;
```

系统作用域模型数（含草稿）。

***

### updatedAt

```ts
readonly updatedAt: string;
```

环境状态更新时间。
