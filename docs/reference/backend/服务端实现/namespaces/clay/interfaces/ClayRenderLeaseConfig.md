# Interface: ClayRenderLeaseConfig

灰度/租约配置。

## Properties

### authoringDeadlineMs

```ts
readonly authoringDeadlineMs: number;
```

authoring 技术图截止时间（毫秒；超时立即服务端渲染，不阻塞生成）。

***

### enabled

```ts
readonly enabled: boolean;
```

总开关（默认 false：全部走服务端渲染）。

***

### familyAllowlist

```ts
readonly familyAllowlist: ReadonlySet<string> | null;
```

家庭 allowlist；null 表示开关打开后全量放开。

***

### heartbeatTtlMs

```ts
readonly heartbeatTtlMs: number;
```

客户端心跳 TTL（毫秒）。

***

### killSwitch?

```ts
readonly killSwitch?: boolean;
```

硬 kill switch（true 时即使总开关打开也全部走服务端，并让客户端 revoke）。

***

### leaseTtlMs

```ts
readonly leaseTtlMs: number;
```

单任务租约 TTL（毫秒）。

***

### maxAttempts

```ts
readonly maxAttempts: number;
```

任务最大尝试次数（超过后兜底服务端渲染）。

***

### modelRenderDeadlineMs

```ts
readonly modelRenderDeadlineMs: number;
```

model_render 任务截止时间（毫秒）。
