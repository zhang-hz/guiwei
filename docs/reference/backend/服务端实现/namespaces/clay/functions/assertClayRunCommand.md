# Function: assertClayRunCommand()

```ts
function assertClayRunCommand(input: ClayRunCommandGuard): void;
```

校验命令是否允许（不写库）。

## Parameters

### input

[`ClayRunCommandGuard`](../interfaces/ClayRunCommandGuard.md)

命令与当前状态。

## Returns

`void`

无返回值；非法时抛 [ClayAuthoringError](../classes/ClayAuthoringError.md)。
