# Interface: PlacementPort

位置解析端口（由 spaces 模块实现，避免跨模块 SQL）。

## Methods

### resolve()

```ts
resolve(familyId: string, target: {
  cellKey?: string;
  containerId?: string;
  inbox?: true;
}): Promise<PlacementState>;
```

解析目标位置。

#### Parameters

##### familyId

`string`

家庭 id。

##### target

目标（cellKey/containerId/inbox）。

###### cellKey?

`string`

###### containerId?

`string`

###### inbox?

`true`

#### Returns

`Promise`\<[`PlacementState`](PlacementState.md)\>

规范化位置；格位/容器不存在时抛 NOT_FOUND。
