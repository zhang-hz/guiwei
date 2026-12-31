# Interface: LabelFieldValues

槽位内容输入：已由实体投影得到（尚未截断）。

## Properties

### footer

```ts
readonly footer: string | null;
```

footer 静态文本（未启用或空为 null）。

***

### location

```ts
readonly location: string | null;
```

位置短路径（房间 · 柜体 · 格位/收纳盒；无位置为 null）；location 槽位快照会收紧分隔符两侧空格。

***

### meta

```ts
readonly meta: string | null;
```

meta 文本（container=颜色名；item=家庭名；未启用或 container 颜色缺失/未知为 null）。

***

### name

```ts
readonly name: string;
```

实体名称（必填；空白由渲染前校验拦截）。

***

### shortCode

```ts
readonly shortCode: string;
```

17 字符 canonical 短码。
