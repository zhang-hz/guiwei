# Function: nextStates()

```ts
function nextStates<S extends string>(map: TransitionMap<S>, from: S): readonly S[];
```

列出某状态的合法后继状态。

## Type Parameters

### S

`S` *extends* `string`

## Parameters

### map

[`TransitionMap`](../type-aliases/TransitionMap.md)\<`S`\>

状态迁移表。

### from

`S`

起始状态。

## Returns

readonly `S`[]

该状态允许到达的状态列表（终态返回空数组）。
