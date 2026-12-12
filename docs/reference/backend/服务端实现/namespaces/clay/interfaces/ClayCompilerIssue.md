# Interface: ClayCompilerIssue

编译器 issue（05 章细码；HTTP 层放 Problem.errors[].code）。

## Properties

### code

```ts
readonly code: string;
```

***

### hint?

```ts
readonly hint?: string;
```

***

### message

```ts
readonly message: string;
```

***

### path

```ts
readonly path: string;
```

***

### severity

```ts
readonly severity: "error" | "warning";
```
