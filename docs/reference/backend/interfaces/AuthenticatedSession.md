# Interface: AuthenticatedSession

会话上下文（由仓储 join 得到；解析器与认证服务共用）。

## Properties

### authMethod?

```ts
authMethod?: string | null;
```

登录方式（旧会话为 null）。

***

### familyId

```ts
familyId: string | null;
```

***

### memberId

```ts
memberId: string | null;
```

***

### role

```ts
role: "owner" | "admin" | "editor" | "viewer" | "child" | null;
```

***

### sessionId

```ts
sessionId: string;
```

***

### stepUpAt?

```ts
stepUpAt?: Date | null;
```

最近一次 Passkey step-up 时间；null 表示从未/不可用。

***

### stepUpMethod?

```ts
stepUpMethod?: string | null;
```

step-up 方式。

***

### userId

```ts
userId: string;
```
