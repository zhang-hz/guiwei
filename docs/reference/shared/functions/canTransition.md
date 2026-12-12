# Function: canTransition()

```ts
function canTransition<S extends string>(
   map: TransitionMap<S>, 
   from: S, 
   to: S
): boolean;
```

判断一次状态迁移是否被迁移表允许。

## Type Parameters

### S

`S` *extends* `string`

## Parameters

### map

[`TransitionMap`](../type-aliases/TransitionMap.md)\<`S`\>

状态迁移表（如 [JOB\_TRANSITIONS](../variables/JOB_TRANSITIONS.md)）。

### from

`S`

起始状态。

### to

`S`

目标状态。

## Returns

`boolean`

边存在于表中时返回 `true`；同状态自迁移按非法处理。
