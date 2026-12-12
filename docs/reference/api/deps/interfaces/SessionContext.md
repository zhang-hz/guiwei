# Interface: SessionContext

已认证会话上下文（由认证模块解析后注入；P2 阶段为占位解析器）。

## Properties

### authMethod?

```ts
readonly authMethod?: string | null;
```

登录方式（旧会话为 undefined）。

***

### scope?

```ts
readonly scope?: FamilyScope;
```

家庭作用域；bootstrap 会话（尚未创建家庭）为 undefined。

***

### sessionId

```ts
readonly sessionId: string;
```

会话记录 ID（`sessions.id`），用于日志与后续会话吊销。

***

### stepUpAt?

```ts
readonly stepUpAt?: Date | null;
```

最近一次 Passkey step-up 时间；undefined 表示从未/不可用。

***

### stepUpMethod?

```ts
readonly stepUpMethod?: string | null;
```

step-up 方式。

***

### userId

```ts
readonly userId: string;
```

用户 ID（无家庭会话也必须有）。
