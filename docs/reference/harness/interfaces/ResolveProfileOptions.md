# Interface: ResolveProfileOptions

Profile 解析选项。

## Properties

### skillIds?

```ts
readonly skillIds?: readonly string[];
```

需要加载的延迟 Skill ID；运行时 Run 必须为空。

***

### toolSwitches?

```ts
readonly toolSwitches?: Readonly<Record<string, boolean>>;
```

管理端工具开关；只影响该 Run 的可见集合，不回写 Registry。
