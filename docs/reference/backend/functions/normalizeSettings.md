# Function: normalizeSettings()

```ts
function normalizeSettings(raw: Record<string, unknown>): {
  ai: {
     enabled: boolean;
  };
  catalog: {
     enabled: boolean;
  };
  model: {
     allowFamilyGeneration: boolean;
  };
  timezone: string;
};
```

家庭设置中影响会话能力开关的归一化视图（未配置时按文档默认值）。

## Parameters

### raw

`Record`\<`string`, `unknown`\>

## Returns

```ts
{
  ai: {
     enabled: boolean;
  };
  catalog: {
     enabled: boolean;
  };
  model: {
     allowFamilyGeneration: boolean;
  };
  timezone: string;
}
```

### ai

```ts
ai: {
  enabled: boolean;
};
```

#### ai.enabled

```ts
enabled: boolean;
```

### catalog

```ts
catalog: {
  enabled: boolean;
};
```

#### catalog.enabled

```ts
enabled: boolean;
```

### model

```ts
model: {
  allowFamilyGeneration: boolean;
};
```

#### model.allowFamilyGeneration

```ts
allowFamilyGeneration: boolean;
```

### timezone

```ts
timezone: string;
```
