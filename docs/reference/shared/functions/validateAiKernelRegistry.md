# Function: validateAiKernelRegistry()

```ts
function validateAiKernelRegistry(): string[];
```

校验 Profile/Skill 注册表自洽（工具存在、工具命名空间与宿主兼容、延迟 Skill 合法）。

## Returns

`string`[]

问题清单；空数组表示通过（Harness 启动时可用）。
