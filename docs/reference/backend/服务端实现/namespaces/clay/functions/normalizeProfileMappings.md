# Function: normalizeProfileMappings()

```ts
function normalizeProfileMappings(mappings: readonly ProfileMappingDraft[]): ProfileMappingDraft[];
```

规范化并排序 revision 映射（按 modelId、fromDigest 升序）。

## Parameters

### mappings

readonly [`ProfileMappingDraft`](../interfaces/ProfileMappingDraft.md)[]

映射清单。

## Returns

[`ProfileMappingDraft`](../interfaces/ProfileMappingDraft.md)[]

排序后的新数组。
