# Class: RunBudgetTracker

Run 预算跟踪器；一次执行切片一个实例。

## Remarks

恢复执行时以检查点中的累计用量作为初始值，`startedAtMs` 取当前切片开始时间：
人工闸门等待不计入时长预算，符合「闸门期间不占用 Worker」的设计。

## Constructors

### Constructor

```ts
new RunBudgetTracker(
   limits: RunBudgetLimits, 
   initialUsage: RunUsage, 
   startedAtMs: number
): RunBudgetTracker;
```

#### Parameters

##### limits

[`RunBudgetLimits`](../interfaces/RunBudgetLimits.md)

预算上限。

##### initialUsage

[`RunUsage`](../interfaces/RunUsage.md)

恢复时的累计用量；新 Run 使用零用量。

##### startedAtMs

`number`

当前执行切片开始时刻（毫秒时间戳）。

#### Returns

`RunBudgetTracker`

## Properties

### limits

```ts
readonly limits: RunBudgetLimits;
```

预算上限（只读）。

## Accessors

### repairCount

#### Get Signature

```ts
get repairCount(): number;
```

已使用输出修复次数。

##### Returns

`number`

***

### revisionCount

#### Get Signature

```ts
get revisionCount(): number;
```

已使用修订次数。

##### Returns

`number`

***

### usage

#### Get Signature

```ts
get usage(): RunUsage;
```

当前累计用量。

##### Returns

[`RunUsage`](../interfaces/RunUsage.md)

## Methods

### beginRevision()

```ts
beginRevision(): RunFailure | null;
```

申请一次修订额度（人工要求修订后继续 AI 迭代）。

#### Returns

[`RunFailure`](../interfaces/RunFailure.md) \| `null`

超过修订上限时返回 `revision_limit` 失败；否则 `null` 并消耗一次额度。

***

### canCallModel()

```ts
canCallModel(nowMs: number): RunFailure | null;
```

模型调用前检查。

#### Parameters

##### nowMs

`number`

当前时刻毫秒时间戳。

#### Returns

[`RunFailure`](../interfaces/RunFailure.md) \| `null`

预算耗尽时返回结构化失败；否则 `null`。

***

### canCallTool()

```ts
canCallTool(nowMs: number): RunFailure | null;
```

工具调用前检查。

#### Parameters

##### nowMs

`number`

当前时刻毫秒时间戳。

#### Returns

[`RunFailure`](../interfaces/RunFailure.md) \| `null`

预算耗尽时返回结构化失败；否则 `null`。

***

### canRepairOutput()

```ts
canRepairOutput(): boolean;
```

是否还有输出修复重试额度。

#### Returns

`boolean`

***

### elapsedMs()

```ts
elapsedMs(nowMs: number): number;
```

当前执行切片已耗时，毫秒。

#### Parameters

##### nowMs

`number`

#### Returns

`number`

***

### recordModelCall()

```ts
recordModelCall(
   usage: LlmUsage, 
   costMicros: number, 
   nowMs: number
): RunFailure | null;
```

记录一次成功的模型调用。

#### Parameters

##### usage

[`LlmUsage`](../interfaces/LlmUsage.md)

该次调用 token/图片用量。

##### costMicros

`number`

该次估算成本，微单位。

##### nowMs

`number`

当前时刻毫秒时间戳。

#### Returns

[`RunFailure`](../interfaces/RunFailure.md) \| `null`

成本或时长超限时返回结构化失败；否则 `null`。

***

### recordRepairOutput()

```ts
recordRepairOutput(): void;
```

记一次输出修复重试。

#### Returns

`void`

***

### recordToolCall()

```ts
recordToolCall(nowMs: number): RunFailure | null;
```

记录一次工具调用。

#### Parameters

##### nowMs

`number`

当前时刻毫秒时间戳。

#### Returns

[`RunFailure`](../interfaces/RunFailure.md) \| `null`

时长超限时返回结构化失败；否则 `null`。

***

### restoreCounters()

```ts
restoreCounters(revisions: number, repairs: number): void;
```

恢复检查点中的修订/修复计数。

#### Parameters

##### revisions

`number`

已使用修订次数。

##### repairs

`number`

已使用输出修复次数。

#### Returns

`void`

***

### snapshotUsage()

```ts
snapshotUsage(): RunUsage;
```

复制当前累计用量（写入检查点/摘要）。

#### Returns

[`RunUsage`](../interfaces/RunUsage.md)
