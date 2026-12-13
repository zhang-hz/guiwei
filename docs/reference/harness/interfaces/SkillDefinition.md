# Interface: SkillDefinition

延迟 Skill 定义：生产可见的高级工具包。

## Remarks

加载 Skill 后才把其工具加入可见集合；Skill 加载与版本随 Run 固定。

## Properties

### description

```ts
readonly description: string;
```

中文用途说明；用于管理端与审计，不进入模型 Prompt。

***

### host

```ts
readonly host: HarnessHost;
```

仅生产宿主可加载 Skill（运行时入口不暴露 Skill 目录）。

***

### id

```ts
readonly id: string;
```

Skill ID（如 `model.shape-gap`）；全局唯一。

***

### requiresNativeToolUpdate

```ts
readonly requiresNativeToolUpdate: boolean;
```

是否需要 Provider 原生 `tool-update`；为 `true` 时回退到 MiMo 必须显式失败。

***

### tools

```ts
readonly tools: readonly string[];
```

该 Skill 激活的工具名；注册表校验其存在与宿主兼容。

***

### version

```ts
readonly version: string;
```

Skill 版本；随 Run 固定并参与审计。
