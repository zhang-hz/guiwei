# Class: ProfileRegistry

Profile/Skill 注册表；一个 Harness 实例持有一个。

## Remarks

注册顺序：先注册工具到 [ToolRegistry](ToolRegistry.md)，再注册 Skill/Profile；
Profile 的延迟 Skill 引用在调用 [ProfileRegistry.assertReady](#assertready) 或解析 Run 时校验。

## Constructors

### Constructor

```ts
new ProfileRegistry(tools: ToolRegistry): ProfileRegistry;
```

#### Parameters

##### tools

[`ToolRegistry`](ToolRegistry.md)

工具注册表；用于校验 Profile 工具白名单与命名空间。

#### Returns

`ProfileRegistry`

## Methods

### assertReady()

```ts
assertReady(): void;
```

启动校验：确认所有 Profile 的延迟 Skill 引用存在且工具可见。

#### Returns

`void`

#### Throws

[ProfileContractError](ProfileContractError.md) 存在缺失 Skill 或工具时抛出。

***

### getProfile()

```ts
getProfile(profileId: string): ProfileDefinition | undefined;
```

取 Profile 定义（只读）；管理端与测试使用。

#### Parameters

##### profileId

`string`

#### Returns

[`ProfileDefinition`](../interfaces/ProfileDefinition.md) \| `undefined`

***

### getSkill()

```ts
getSkill(skillId: string): SkillDefinition | undefined;
```

取 Skill 定义（只读）；管理端与测试使用。

#### Parameters

##### skillId

`string`

#### Returns

[`SkillDefinition`](../interfaces/SkillDefinition.md) \| `undefined`

***

### listProfiles()

```ts
listProfiles(): readonly ProfileDefinition[];
```

已注册 Profile 列表（按注册顺序）。

#### Returns

readonly [`ProfileDefinition`](../interfaces/ProfileDefinition.md)[]

***

### listSkills()

```ts
listSkills(): readonly SkillDefinition[];
```

已注册 Skill 列表（按注册顺序）。

#### Returns

readonly [`SkillDefinition`](../interfaces/SkillDefinition.md)[]

***

### registerProfile()

```ts
registerProfile(definition: ProfileDefinition): void;
```

注册 Profile。

#### Parameters

##### definition

[`ProfileDefinition`](../interfaces/ProfileDefinition.md)

Profile 定义。

#### Returns

`void`

#### Throws

[ProfileContractError](ProfileContractError.md) 结构非法、ID 重复或工具不可用时抛出。

***

### registerProfiles()

```ts
registerProfiles(definitions: readonly ProfileDefinition[]): void;
```

批量注册 Profile；任一失败即终止启动。

#### Parameters

##### definitions

readonly [`ProfileDefinition`](../interfaces/ProfileDefinition.md)[]

#### Returns

`void`

***

### registerSkill()

```ts
registerSkill(definition: SkillDefinition): void;
```

注册延迟 Skill。

#### Parameters

##### definition

[`SkillDefinition`](../interfaces/SkillDefinition.md)

Skill 定义。

#### Returns

`void`

#### Throws

[ProfileContractError](ProfileContractError.md) 结构非法、ID 重复或工具不可用时抛出。

***

### registerSkills()

```ts
registerSkills(definitions: readonly SkillDefinition[]): void;
```

批量注册 Skill；任一失败即终止启动。

#### Parameters

##### definitions

readonly [`SkillDefinition`](../interfaces/SkillDefinition.md)[]

#### Returns

`void`

***

### resolve()

```ts
resolve(profileId: string, options?: ResolveProfileOptions): ProfileSnapshot;
```

解析 Run 启动快照。

#### Parameters

##### profileId

`string`

Profile ID。

##### options?

[`ResolveProfileOptions`](../interfaces/ResolveProfileOptions.md) = `{}`

工具开关与已加载 Skill。

#### Returns

[`ProfileSnapshot`](../interfaces/ProfileSnapshot.md)

冻结的 Profile 快照（版本、可见工具名、Skill 集合、原生 tool-update 需求）。

#### Throws

[ProfileContractError](ProfileContractError.md) Profile/Skill 缺失、开关引用未知工具时抛出。
