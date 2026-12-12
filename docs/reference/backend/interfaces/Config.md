# Interface: Config

应用配置：启动校验后不可变，按部署层级分组。

## Properties

### ai

```ts
readonly ai: AiConfig;
```

***

### api

```ts
readonly api: ApiConfig;
```

***

### authSecurity

```ts
readonly authSecurity: AuthSecurityConfig;
```

***

### catalog

```ts
readonly catalog: CatalogConfig;
```

***

### context

```ts
readonly context: ConfigContext;
```

***

### database

```ts
readonly database: DatabaseConfig;
```

***

### jobs

```ts
readonly jobs: JobsConfig;
```

***

### media

```ts
readonly media: MediaConfig;
```

***

### models

```ts
readonly models: ModelConfig;
```

***

### nodeEnv

```ts
readonly nodeEnv: "development" | "test" | "production";
```

***

### observability

```ts
readonly observability: ObservabilityConfig;
```

***

### ops

```ts
readonly ops: OpsConfig;
```

***

### publicOrigin

```ts
readonly publicOrigin: string | undefined;
```

WebAuthn RP Origin / Cookie 域 / 链接生成基准；服务进程必填。

***

### retention

```ts
readonly retention: RetentionConfig;
```

保留策略窗口（ops.cleanup）。

***

### search

```ts
readonly search: SearchConfig;
```

***

### session

```ts
readonly session: SessionConfig;
```
