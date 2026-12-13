# Interface: ItemLocationReader

位置读取端口：把物品位置 id 解析为可展示的名称/路径。

## Remarks

生产实现由 spaces 模块提供（读 rooms/cabinets/cells/containers 表），items 只做
结构化字段拼接与深链；避免跨模块 SQL。

## Methods

### describeLocation()

```ts
describeLocation(familyId: string, target: {
  cabinetId: string | null;
  cellId: string | null;
  containerId: string | null;
}): Promise<ItemLocationSnapshot>;
```

描述物品位置。

#### Parameters

##### familyId

`string`

家庭 id（作用域过滤）。

##### target

位置 id 组合（cabinetId/cellId/containerId 可空）。

###### cabinetId

`string` \| `null`

###### cellId

`string` \| `null`

###### containerId

`string` \| `null`

#### Returns

`Promise`\<[`ItemLocationSnapshot`](ItemLocationSnapshot.md)\>

位置快照；无位置（待归位）时各 id 为 null 且 pathText 为「待归位」。
