# Interface: StackPresetResult

预设生成结果；`placements` 与输入容器顺序一一对应，`warnings` 为软提示。

## Properties

### placements

```ts
readonly placements: readonly {
  containerId: string;
  placement: StackPlacement;
}[];
```

每个容器的新 placement。

***

### warnings

```ts
readonly warnings: readonly {
  code: "STACK_STABILITY";
  message: string;
}[];
```

软提示（不阻止保存）；数量与预设不匹配时给出。
