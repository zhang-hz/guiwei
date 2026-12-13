# Class: SceneService

场景服务。

## Constructors

### Constructor

```ts
new SceneService(options: SceneServiceOptions): SceneService;
```

#### Parameters

##### options

[`SceneServiceOptions`](../interfaces/SceneServiceOptions.md)

UoW、时钟与空间服务。

#### Returns

`SceneService`

## Methods

### getCabinetItems()

```ts
getCabinetItems(scope: SpaceScope, cabinetId: string): Promise<Record<string, unknown>>;
```

柜内物品按格位分组（空格位也返回，容量只展示）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### cabinetId

`string`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### getLocationTree()

```ts
getLocationTree(scope: SpaceScope, withContainers: boolean): Promise<Record<string, unknown>>;
```

位置树（房间 → 柜体 → 格位 → 容器摘要 + 待归位计数）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### withContainers

`boolean`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### getScene()

```ts
getScene(
   scope: SpaceScope, 
   cabinetId: string, 
   detail: "full" | "summary"
): Promise<{
  body: Record<string, unknown>;
  etag: string;
}>;
```

柜体场景（`detail=full` 或 `summary`），返回 ETag 供条件请求。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

家庭作用域。

##### cabinetId

`string`

柜体 id。

##### detail

`"full"` \| `"summary"`

详细度。

#### Returns

`Promise`\<\{
  `body`: `Record`\<`string`, `unknown`\>;
  `etag`: `string`;
\}\>

响应体与 ETag。
