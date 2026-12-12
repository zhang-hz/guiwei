# Function: computeProfilePlanDigest()

```ts
function computeProfilePlanDigest(input: {
  activeProfile: string;
  bindingFingerprint: string;
  referencedRevisions: readonly string[];
  revisionMappings: readonly ProfileMappingDraft[];
  targetProfile: string;
}): string;
```

计算 RuntimeProfile preflight 计划摘要。

## Parameters

### input

当前/目标 profile、映射、被引用 revision 集合与绑定摘要。

#### activeProfile

`string`

#### bindingFingerprint

`string`

#### referencedRevisions

readonly `string`[]

#### revisionMappings

readonly [`ProfileMappingDraft`](../interfaces/ProfileMappingDraft.md)[]

#### targetProfile

`string`

## Returns

`string`

`sha256:` 计划摘要。
