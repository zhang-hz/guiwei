# Class: ToolRegistry

工具注册表。

## Remarks

构造时自动注册 Harness 自带的 `tool.result.read`（读取本 Run 的 artifact 分页），
因此 Profile 解析出来的可见集合可以安全追加该工具。注册顺序不影响执行顺序（执行按模型调用顺序串行）。

## Constructors

### Constructor

```ts
new ToolRegistry(artifacts: ArtifactStore): ToolRegistry;
```

#### Parameters

##### artifacts

[`ArtifactStore`](../interfaces/ArtifactStore.md)

产物存储端口；用于自带 `tool.result.read` 工具。

#### Returns

`ToolRegistry`

## Accessors

### size

#### Get Signature

```ts
get size(): number;
```

已注册工具数量。

##### Returns

`number`

## Methods

### get()

```ts
get(name: string): ToolDefinition;
```

取工具定义。

#### Parameters

##### name

`string`

工具名。

#### Returns

[`ToolDefinition`](../interfaces/ToolDefinition.md)

工具定义。

#### Throws

[ToolContractError](ToolContractError.md) 未注册时抛出。

***

### has()

```ts
has(name: string): boolean;
```

工具是否已注册。

#### Parameters

##### name

`string`

#### Returns

`boolean`

***

### list()

```ts
list(): readonly ToolDefinition[];
```

全部已注册工具（注册顺序）；仅供管理端与审计只读使用。

#### Returns

readonly [`ToolDefinition`](../interfaces/ToolDefinition.md)[]

***

### register()

```ts
register(tool: ToolDefinition): void;
```

注册工具。

#### Parameters

##### tool

[`ToolDefinition`](../interfaces/ToolDefinition.md)

工具定义。

#### Returns

`void`

#### Throws

[ToolContractError](ToolContractError.md) 契约不完整、命名空间/副作用越权或名称重复时抛出。

***

### registerAll()

```ts
registerAll(tools: readonly ToolDefinition[]): void;
```

批量注册；任一失败则整体失败（启动阶段 fail fast）。

#### Parameters

##### tools

readonly [`ToolDefinition`](../interfaces/ToolDefinition.md)[]

工具定义列表。

#### Returns

`void`

***

### resolveVisible()

```ts
resolveVisible(names: readonly string[], host: HarnessHost): readonly ToolDefinition[];
```

按 Profile 声明解析可见工具集合。

#### Parameters

##### names

readonly `string`[]

工具名列表（Profile 基础工具 ∪ 已加载 Skill 工具）。

##### host

[`HarnessHost`](../type-aliases/HarnessHost.md)

当前 Run 宿主。

#### Returns

readonly [`ToolDefinition`](../interfaces/ToolDefinition.md)[]

按声明顺序返回的工具定义；不存在或命名空间越权时抛错（Run 启动失败，不静默裁剪）。

#### Throws

[ToolContractError](ToolContractError.md) 工具缺失、重复声明或命名空间不被宿主允许时抛出。
