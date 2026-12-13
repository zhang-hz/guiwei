# Interface: ModelLibraryRetentionCutoffs

模型库工作台清理截止时刻。

## Properties

### runsBefore

```ts
readonly runsBefore: Date;
```

终态运行截止时刻：`finished_at` 早于该时刻才删除。

***

### workbenchBefore

```ts
readonly workbenchBefore: Date;
```

终态 target/batch 截止时刻：`updated_at` 早于该时刻才删除。
