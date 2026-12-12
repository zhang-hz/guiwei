# Interface: AiAvailability

三层可用性：部署级 + 家庭级 + 成员级同时为真才可调用。

## Properties

### deploymentEnabled

```ts
readonly deploymentEnabled: boolean;
```

部署级 AI 开关（`AI_ENABLED`）。

***

### familyEnabled

```ts
readonly familyEnabled: boolean;
```

家庭设置 `settings.ai.enabled`。

***

### memberAvailable

```ts
readonly memberAvailable: boolean;
```

成员被管理员授予 AI（`family_members.ai_enabled`）。
