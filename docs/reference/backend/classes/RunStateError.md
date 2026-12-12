# Class: RunStateError

Run 状态机违约（内部不变量被破坏，不应由用户输入直接触发）。

## Remarks

映射为 500 `INTERNAL`；出现即表示 service 编排或代码有缺陷，需修复而不是降级。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new RunStateError(message: string): RunStateError;
```

#### Parameters

##### message

`string`

违约说明（含 Run 状态与目标状态）。

#### Returns

`RunStateError`

#### Overrides

`Error.constructor`

## Properties

### code

```ts
readonly code: "RUN_STATE_INVALID" = 'RUN_STATE_INVALID';
```

内部错误标识。
