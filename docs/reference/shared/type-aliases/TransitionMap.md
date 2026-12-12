# Type Alias: TransitionMap\<S *extends* `string`\>

```ts
type TransitionMap<S extends string> = Readonly<Record<S, readonly S[]>>;
```

状态迁移表：键为起始状态，值为允许到达的状态集合；未出现的状态视为终态。

## Type Parameters

### S

`S` *extends* `string`
