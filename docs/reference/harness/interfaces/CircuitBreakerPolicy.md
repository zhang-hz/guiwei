# Interface: CircuitBreakerPolicy

熔断策略：按 Provider + 能力维护在进程内。

## Properties

### failureThreshold

```ts
readonly failureThreshold: number;
```

窗口内失败次数阈值；达到即打开。

***

### openMs

```ts
readonly openMs: number;
```

打开持续时间，毫秒；到期后允许一次试探。

***

### windowMs

```ts
readonly windowMs: number;
```

统计窗口，毫秒。
