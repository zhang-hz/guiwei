# Type Alias: ToolSwitchConfig

```ts
type ToolSwitchConfig = Readonly<Record<string, boolean>>;
```

管理端工具开关：按工具名启用/禁用，只对 Profile 内已声明工具生效；新 Run 生效。

## Remarks

值 `false` 表示禁用；未出现的工具保持默认启用。未知工具名在解析 Run 时报错，避免开关配置静默失效。
