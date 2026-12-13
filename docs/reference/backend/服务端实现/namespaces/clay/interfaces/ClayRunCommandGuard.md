# Interface: ClayRunCommandGuard

命令校验输入。

## Properties

### command

```ts
readonly command: ClayRunCommand;
```

命令。

***

### expectedSourceHash

```ts
readonly expectedSourceHash: string;
```

期望 Source 哈希（取消/继续/检查必填）。

***

### expectedWorkspaceVersion

```ts
readonly expectedWorkspaceVersion: number;
```

期望工作区版本（取消/继续/检查必填）。

***

### runStatus

```ts
readonly runStatus: "done" | "queued" | "running" | "waiting_human" | "failed" | "canceled";
```

Run 当前状态（queued 视为活动）。

***

### sourceHash

```ts
readonly sourceHash: string;
```

当前 Source 哈希。

***

### workspaceStatus

```ts
readonly workspaceStatus: ClayWorkspaceStatus;
```

当前工作区状态。

***

### workspaceVersion

```ts
readonly workspaceVersion: number;
```

当前工作区版本。
