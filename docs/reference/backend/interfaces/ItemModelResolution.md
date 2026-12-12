# Interface: ItemModelResolution

模型解析结果（物品 DTO 的唯一模型数据来源）。

## Properties

### currentRevisionDigest

```ts
readonly currentRevisionDigest: string | null;
```

模型当前发布 revision 摘要；无当前指针为 null。

***

### displayDimsCm

```ts
readonly displayDimsCm: ItemModelDisplayDims | null;
```

模型展示尺寸（测量缺失/不可用为 null）。

***

### irHash

```ts
readonly irHash: string | null;
```

IR 内容摘要的十六进制部分（64 位小写；不可用为 null）。

***

### irUrl

```ts
readonly irUrl: string | null;
```

IR 内容地址（不可用为 null）。

***

### manifestUrl

```ts
readonly manifestUrl: string | null;
```

精确 revision manifest 地址（不可变；摘要未知时为 null）。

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

模型名（模型不可见时为 null，不泄露其他家庭信息）。

***

### reason

```ts
readonly reason: 
  | "model_missing"
  | "model_hidden"
  | "revision_missing"
  | "legacy_revision_unresolved"
  | "runtime_profile_mismatch"
  | "asset_missing"
  | null;
```

不可用原因；可用为 null。

***

### revisionDigest

```ts
readonly revisionDigest: string | null;
```

绑定 revision 内容摘要（旧绑定经迁移桥解析；无法解析为 null）。

***

### scope

```ts
readonly scope: "family" | "system" | null;
```

模型作用域（模型缺失时为 null）。

***

### stats

```ts
readonly stats: ItemModelStatsView | null;
```

结构统计（测量缺失/不可用为 null）。

***

### status

```ts
readonly status: "exact" | "unavailable";
```

解析状态：精确可用 / 不可用（无 fallback）。

***

### thumbUrl

```ts
readonly thumbUrl: string | null;
```

缩略图内容地址（hero 预览；不可用为 null）。
