# Variable: ProblemReferenceCounts

```ts
const ProblemReferenceCounts: ZodObject<{
  activeRuns: ZodNumber;
  activeTargets: ZodNumber;
  bindings: ZodNumber;
}, $strip>;
```

硬删除引用守卫的引用计数（`MODEL_IN_USE` 的 Problem 扩展）。

约束：三个计数都是当前事务内读取的一致快照；任一大于 0 即拒绝删除，不提供强制删除。
