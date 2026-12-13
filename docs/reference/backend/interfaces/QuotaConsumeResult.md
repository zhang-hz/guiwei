# Interface: QuotaConsumeResult

额度消耗结果。

## Properties

### allowed

```ts
readonly allowed: boolean;
```

是否成功（false 表示超限）。

***

### limit

```ts
readonly limit: number;
```

周期额度。

***

### used

```ts
readonly used: number;
```

当前已用次数。
