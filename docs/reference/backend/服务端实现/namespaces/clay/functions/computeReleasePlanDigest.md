# Function: computeReleasePlanDigest()

```ts
function computeReleasePlanDigest(input: {
  bindingFingerprint: string;
  conflicts: readonly ReleaseConflictDraft[];
  manifestDigest: string;
  targetSetFingerprint: string;
}): string;
```

计算导入计划摘要。

## Parameters

### input

发行物摘要、目标系统集指纹、绑定摘要与冲突清单。

#### bindingFingerprint

`string`

#### conflicts

readonly [`ReleaseConflictDraft`](../interfaces/ReleaseConflictDraft.md)[]

#### manifestDigest

`string`

#### targetSetFingerprint

`string`

## Returns

`string`

`sha256:` 计划摘要。
