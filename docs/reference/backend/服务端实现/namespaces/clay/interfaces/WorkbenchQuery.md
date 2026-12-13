# Interface: WorkbenchQuery

工作台列表查询的规范化参数。

## Properties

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

### scope

```ts
readonly scope: "family" | "system" | null;
```

作用域过滤；null 表示管理员看 system + 本家庭，普通成员只看本家庭。

***

### status

```ts
readonly status: "draft" | "published" | null;
```

草稿/已发布过滤。
