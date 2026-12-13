# Function: isTerminalState()

```ts
function isTerminalState<S extends string>(map: TransitionMap<S>, state: S): boolean;
```

判断状态是否为终态（迁移表中后继为空）。

## Type Parameters

### S

`S` *extends* `string`

## Parameters

### map

[`TransitionMap`](../type-aliases/TransitionMap.md)\<`S`\>

状态迁移表。

### state

`S`

待判断状态。

## Returns

`boolean`

无合法后继时返回 `true`。
