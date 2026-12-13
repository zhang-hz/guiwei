# Interface: ProfileSnapshot

Run 创建时冻结的 Profile 快照：版本、工具可见集合与 Skill 集合在 Run 内不可变。

## Properties

### profile

```ts
readonly profile: ProfileDefinition;
```

Profile 定义（含版本与预算）。

***

### requiresNativeToolUpdate

```ts
readonly requiresNativeToolUpdate: boolean;
```

是否因 Profile 或 Skill 需要 Provider 原生 `tool-update`。

***

### skills

```ts
readonly skills: readonly SkillDefinition[];
```

已加载的延迟 Skill；运行时 Run 恒为空。

***

### visibleToolNames

```ts
readonly visibleToolNames: readonly string[];
```

已解析的可见工具名集合（已应用管理端开关）。
