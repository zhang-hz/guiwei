# Interface: StageCheckpointData

业务阶段检查点：与实现级设计 §4.2 的最小结构对齐。

## Remarks

Harness 不解释这些字段；模型生产管线在阶段之间更新并写回，恢复时按 `stage` 跳过已通过阶段。

## Properties

### compile

```ts
readonly compile: 
  | {
  hash: string;
  nodes: number;
  triangles: number;
}
  | null;
```

编译统计；未编译为 `null`。

***

### contentHash

```ts
readonly contentHash: string | null;
```

草稿内容哈希；无草稿为 `null`。

***

### draftRevision

```ts
readonly draftRevision: string | null;
```

当前草稿 revision ID；无草稿为 `null`。

***

### renders

```ts
readonly renders: 
  | {
  fileIds: readonly string[];
  viewSetVersion: string;
}
  | null;
```

派生渲染结果；未渲染为 `null`。

***

### reviewId

```ts
readonly reviewId: string | null;
```

AI 审查记录 ID；未审查为 `null`。

***

### stage

```ts
readonly stage: string;
```

当前业务阶段（如 `authoring`/`rendering`/`awaiting_preview`）；由上层阶段机维护。

***

### validation

```ts
readonly validation: JsonValue;
```

校验结果摘要；未校验为 `null`。
