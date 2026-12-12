# Interface: BoundModelReadResult

绑定读取结果。

## Properties

### activeRuntimeProfile

```ts
readonly activeRuntimeProfile: string | null;
```

当前 RuntimeProfile（环境值；library_state 缺失为 null）。

***

### currentRevisionDigest

```ts
readonly currentRevisionDigest: string | null;
```

模型当前发布 revision 摘要；无当前指针/模型缺失为 null。

***

### modelId

```ts
readonly modelId: string;
```

绑定模型 id。

***

### modelName

```ts
readonly modelName: string | null;
```

模型名；模型缺失或不可见时为 null（不泄露其他家庭信息）。

***

### revision

```ts
readonly revision: BoundModelRevisionContent | null;
```

revision 内容；不可用为 null。

***

### revisionDigest

```ts
readonly revisionDigest: string | null;
```

绑定 revision 摘要（经迁移桥解析后）；无法解析为 null。

***

### scope

```ts
readonly scope: "family" | "system" | null;
```

模型作用域；模型缺失时为 null。

***

### unavailableReason

```ts
readonly unavailableReason: 
  | "model_missing"
  | "model_hidden"
  | "revision_missing"
  | "legacy_revision_unresolved"
  | "runtime_profile_mismatch"
  | "asset_missing"
  | null;
```

不可用原因；可用（exact）为 null。
