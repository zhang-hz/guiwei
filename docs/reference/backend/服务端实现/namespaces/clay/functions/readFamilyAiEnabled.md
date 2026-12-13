# Function: readFamilyAiEnabled()

```ts
function readFamilyAiEnabled(settings: unknown): boolean;
```

读取家庭 settings 中的 AI 开关（与旧实现同语义：`settings.ai.enabled === false` 视为关闭）。

## Parameters

### settings

`unknown`

`families.settings` JSONB。

## Returns

`boolean`

是否允许家庭使用 AI。
