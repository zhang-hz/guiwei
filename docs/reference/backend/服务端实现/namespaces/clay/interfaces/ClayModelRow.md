# Interface: ClayModelRow

`clay_models` 行。

## Properties

### aliases

```ts
readonly aliases: readonly string[];
```

***

### category

```ts
readonly category: string;
```

***

### cover\_file\_id

```ts
readonly cover_file_id: string | null;
```

***

### created\_at

```ts
readonly created_at: Date;
```

***

### created\_by

```ts
readonly created_by: string | null;
```

***

### credit

```ts
readonly credit: string | null;
```

***

### default\_color

```ts
readonly default_color: string;
```

***

### default\_dims\_cm

```ts
readonly default_dims_cm: unknown;
```

***

### deleted\_at

```ts
readonly deleted_at: Date | null;
```

***

### family\_id

```ts
readonly family_id: string | null;
```

***

### id

```ts
readonly id: string;
```

***

### license

```ts
readonly license: unknown;
```

***

### model\_status

```ts
readonly model_status: "active" | "deprecated" | "archived";
```

***

### name

```ts
readonly name: string;
```

系统库稳定业务键（如 `system.usb-cable`）；家庭模型为 null。

#### Remarks

同一目标重新生成复用该键对应的模型身份，只追加 revision。

***

### packaging\_of

```ts
readonly packaging_of: string | null;
```

***

### scope

```ts
readonly scope: "family" | "system";
```

***

### shape\_category

```ts
readonly shape_category: string | null;
```

***

### tags

```ts
readonly tags: readonly string[];
```

***

### updated\_at

```ts
readonly updated_at: Date;
```

***

### updated\_by

```ts
readonly updated_by: string | null;
```

***

### version

```ts
readonly version: number;
```
