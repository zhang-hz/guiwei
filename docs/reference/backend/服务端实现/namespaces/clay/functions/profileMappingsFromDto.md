# Function: profileMappingsFromDto()

```ts
function profileMappingsFromDto(mappings: readonly {
  fromDigest: string;
  modelId: string;
  toDigest: string;
}[]): ProfileMappingDraft[];
```

把共享映射 DTO 转为内部映射草稿。

## Parameters

### mappings

readonly \{
  `fromDigest`: `string`;
  `modelId`: `string`;
  `toDigest`: `string`;
\}[]

共享 DTO 映射。

## Returns

[`ProfileMappingDraft`](../interfaces/ProfileMappingDraft.md)[]

内部映射草稿。
