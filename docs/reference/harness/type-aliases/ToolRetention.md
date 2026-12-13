# Type Alias: ToolRetention

```ts
type ToolRetention = 
  | {
  mode: "none";
}
  | {
  maxChars: number;
  mode: "head";
}
  | {
  maxChars: number;
  mode: "tail";
}
  | {
  headChars: number;
  mode: "headTail";
  tailChars: number;
};
```

工具结果保留策略（仅影响模型上下文，不改变 canonical value）。

- `none`：完整回填（仅用于极小结果）；
- `head`：保留前 N 字符；
- `tail`：保留后 N 字符；
- `headTail`：保留前 N + 后 M 字符，中间以精确 omitted 计数标记。
