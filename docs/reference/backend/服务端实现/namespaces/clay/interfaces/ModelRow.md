# Interface: ModelRow

`models` 表行。

## Properties

### category

```ts
readonly category: string | null;
```

分类。

***

### cover\_asset\_digest

```ts
readonly cover_asset_digest: string | null;
```

封面资产摘要。

***

### created\_at

```ts
readonly created_at: Date;
```

创建时间。

***

### created\_by

```ts
readonly created_by: string | null;
```

创建者。

***

### current\_revision\_digest

```ts
readonly current_revision_digest: string | null;
```

当前发布 revision 内容摘要；null 表示草稿。

***

### description

```ts
readonly description: string | null;
```

简介。

***

### family\_id

```ts
readonly family_id: string | null;
```

家庭 id；系统作用域为 null。

***

### id

```ts
readonly id: string;
```

全局不透明 id（UUIDv7）。

***

### name

```ts
readonly name: string;
```

展示名。

***

### published\_at

```ts
readonly published_at: Date | null;
```

当前指针最近一次设置时间。

***

### published\_by

```ts
readonly published_by: string | null;
```

当前指针最近一次执行者。

***

### scope

```ts
readonly scope: "family" | "system";
```

作用域。

***

### tags

```ts
readonly tags: readonly string[];
```

标签。

***

### updated\_at

```ts
readonly updated_at: Date;
```

更新时间。

***

### version

```ts
readonly version: number;
```

乐观锁版本。
