# Interface: StartRunRequest

Run 启动请求；运行时与生产共用。

## Remarks

输入消息由宿主装配（Prompt 模板由 `ai` 模块版本化维护），Harness 只记录版本并负责执行。

## Properties

### budget?

```ts
readonly budget?: Partial<RunBudgetLimits>;
```

预算收紧（只能少于或等于 Profile 上限，由 Host 负责）；省略使用 Profile 预算。

***

### inputSummary?

```ts
readonly inputSummary?: JsonValue;
```

输入摘要覆盖；省略时由 Harness 生成只含计数的摘要。

***

### messages

```ts
readonly messages: readonly LlmMessage[];
```

初始会话消息（系统提示 + 用户输入）。

***

### outputSchema?

```ts
readonly outputSchema?: JsonSchema | null;
```

输出 schema；省略或 `null` 表示纯文本输出。

***

### profileId

```ts
readonly profileId: string;
```

Profile ID；运行时入口自动选择，生产基础 Profile 自动激活。

***

### promptBinding

```ts
readonly promptBinding: PromptBinding;
```

Prompt/Schema 版本与生成参数。

***

### scope

```ts
readonly scope: RunScope;
```

Run 作用域；家庭作用域由 Harness 注入工具。

***

### skillIds?

```ts
readonly skillIds?: readonly string[];
```

已加载的延迟 Skill ID；运行时 Run 必须为空。

***

### toolSwitches?

```ts
readonly toolSwitches?: Readonly<Record<string, boolean>>;
```

管理端工具开关快照；Run 内不变。
