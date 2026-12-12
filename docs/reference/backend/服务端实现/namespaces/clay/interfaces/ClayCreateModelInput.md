# Interface: ClayCreateModelInput

创建模型入参（模型身份 + 初始 draft 条目同一事务）。

## Properties

### aliases?

```ts
readonly aliases?: readonly string[];
```

***

### category

```ts
readonly category: string;
```

***

### createdBy?

```ts
readonly createdBy?: string | null;
```

***

### credit?

```ts
readonly credit?: string | null;
```

***

### defaultColor?

```ts
readonly defaultColor?: string;
```

***

### defaultDimsCm

```ts
readonly defaultDimsCm: readonly [number, number, number];
```

***

### familyId

```ts
readonly familyId: string | null;
```

***

### libraryKey?

```ts
readonly libraryKey?: string | null;
```

系统库稳定业务键（仅 `scope='system'` 使用）。

#### Remarks

部分唯一索引保证同键只有一个未删除模型；家庭模型必须为 null。

***

### license?

```ts
readonly license?: unknown;
```

***

### name

```ts
readonly name: string;
```

***

### packagingOf?

```ts
readonly packagingOf?: string | null;
```

***

### requestId?

```ts
readonly requestId?: string | null;
```

***

### scope

```ts
readonly scope: "family" | "system";
```

***

### shapeCategory?

```ts
readonly shapeCategory?: string | null;
```

***

### tags?

```ts
readonly tags?: readonly string[];
```
