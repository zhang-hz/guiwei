# Variable: BUILTIN\_SKILL\_DEFINITIONS

```ts
const BUILTIN_SKILL_DEFINITIONS: readonly SkillDefinition[];
```

内置 Skill 模板。

## Remarks

`model.batch` 与 `model.sampling` 属于 P1 边界，首版不开放 Web 入口；
延迟工具的激活依赖 Provider 原生 `tool-update`，回退到不支持的 Provider 时显式失败。
