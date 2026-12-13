# Interface: ClayIssue

结构化 issue（编译/门禁错误；写入 Problem.errors）。

## Properties

### code

```ts
readonly code: string;
```

细码（如 CLAY_IMPORT_FORBIDDEN）。

***

### hint?

```ts
readonly hint?: string;
```

修复提示（工具给 AI 用）。

***

### message

```ts
readonly message: string;
```

中文说明。

***

### path

```ts
readonly path: string;
```

字段/行列路径。
