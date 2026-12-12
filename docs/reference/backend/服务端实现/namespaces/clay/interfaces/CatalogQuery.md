# Interface: CatalogQuery

目录读查询的规范化参数。

## Properties

### category

```ts
readonly category: string | null;
```

分类过滤。

***

### cursor

```ts
readonly cursor: 
  | {
  id: string;
  updatedAt: Date;
}
  | null;
```

游标（已解码的排序键 + id）。

***

### limit

```ts
readonly limit: number;
```

每页条数（1–100）。

***

### q

```ts
readonly q: string | null;
```

名称/描述包含匹配。

***

### scope

```ts
readonly scope: "family" | "system" | null;
```

作用域过滤；null 表示 system + 当前家庭。

***

### tag

```ts
readonly tag: string | null;
```

标签过滤。
