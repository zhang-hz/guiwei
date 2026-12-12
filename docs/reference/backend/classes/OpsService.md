# Class: OpsService

运维中心服务。

## Constructors

### Constructor

```ts
new OpsService(options: OpsServiceOptions): OpsService;
```

#### Parameters

##### options

[`OpsServiceOptions`](../interfaces/OpsServiceOptions.md)

宿主控制端口、事务边界与时钟。

#### Returns

`OpsService`

## Methods

### createAction()

```ts
createAction(
   scope: FamilyScope, 
   input: {
  action: "backup" | "verify" | "gc" | "cert-renew";
  replayOf?: string;
}, 
   meta: OpsActionMeta
): Promise<{
  action: "backup" | "verify" | "gc" | "cert-renew";
  exitCode: number | null;
  finishedAt: string | null;
  message: string | null;
  requestedAt: string;
  requestId: string;
  startedAt: string | null;
  status: "queued" | "running" | "failed" | "succeeded";
}>;
```

提交一键运维操作（owner）：校验重放、写审计意图、经代理入队。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域（审计的操作者/家庭）。

##### input

动作白名单请求（可带 `replayOf`）。

###### action

`"backup"` \| `"verify"` \| `"gc"` \| `"cert-renew"` = `OpsActionKind`

动作类型：立即备份 / 校验最近备份 / 清理保留 / 证书续期并部署。

###### replayOf?

`string` = `...`

可选：要重放的已失败原请求 UUID；仅原请求 `failed` 且动作一致时接受。

##### meta

[`OpsActionMeta`](../interfaces/OpsActionMeta.md)

HTTP 请求链路 id。

#### Returns

`Promise`\<\{
  `action`: `"backup"` \| `"verify"` \| `"gc"` \| `"cert-renew"`;
  `exitCode`: `number` \| `null`;
  `finishedAt`: `string` \| `null`;
  `message`: `string` \| `null`;
  `requestedAt`: `string`;
  `requestId`: `string`;
  `startedAt`: `string` \| `null`;
  `status`: `"queued"` \| `"running"` \| `"failed"` \| `"succeeded"`;
\}\>

已排队的操作状态（HTTP 202 响应体）。

#### Throws

代理不可用 503 `NOT_READY`；同动作排队/运行中 409；重放非法 409/422。

***

### getAction()

```ts
getAction(requestId: string): Promise<{
  action: "backup" | "verify" | "gc" | "cert-renew";
  exitCode: number | null;
  finishedAt: string | null;
  message: string | null;
  requestedAt: string;
  requestId: string;
  startedAt: string | null;
  status: "queued" | "running" | "failed" | "succeeded";
}>;
```

查询一键操作状态：结果 → 排队请求 → 状态快照近期记录。

#### Parameters

##### requestId

`string`

操作请求 id（公开 UUID）。

#### Returns

`Promise`\<\{
  `action`: `"backup"` \| `"verify"` \| `"gc"` \| `"cert-renew"`;
  `exitCode`: `number` \| `null`;
  `finishedAt`: `string` \| `null`;
  `message`: `string` \| `null`;
  `requestedAt`: `string`;
  `requestId`: `string`;
  `startedAt`: `string` \| `null`;
  `status`: `"queued"` \| `"running"` \| `"failed"` \| `"succeeded"`;
\}\>

契约 `AdminOpsAction`。

#### Throws

requestId 非法/记录不存在（404）；代理故障（503）。

***

### getStatus()

```ts
getStatus(): Promise<{
  actions:   | {
     pending: number;
     recent: {
        action: "backup" | "verify" | "gc" | "cert-renew";
        finishedAt: string | null;
        message: string | null;
        requestedAt: string;
        requestId: string;
        status: "queued" | "running" | "failed" | "succeeded";
     }[];
     running?: {
        action: "backup" | "verify" | "gc" | "cert-renew";
        requestedAt: string;
        requestedBy: string | null;
        requestId: string;
        startedAt: string | null;
        status: "queued" | "running" | "failed" | "succeeded";
     }[];
   }
     | null;
  backup:   | {
     authority?: "oss" | "local-archive-deviation";
     history?: {
        at: string | null;
        backupId: string | null;
        dbBytes: number | null;
        mediaFiles: number | null;
        remoteDir: string | null;
        status: "failed" | "unknown" | "ok";
        verified: boolean;
     }[];
     lastBackup:   | {
        at: string | null;
        dbBytes: number | null;
        dbSha256: string | null;
        error?: string;
        label: string | null;
        mediaBytes: number | null;
        mediaFiles: number | null;
        ossBytes: number | null;
        ossObjects: number | null;
        remoteDir: string | null;
        status: "failed" | "unknown" | "ok";
        verified: boolean;
      }
        | null;
     lastDrill:   | {
        at: string | null;
        counts: Record<string, number>;
        message?: string;
        rtoSeconds: number | null;
        status: "failed" | "unknown" | "ok";
        thawSeconds: number | null;
      }
        | null;
     lastFailure?:   | {
        at: string | null;
        message: string | null;
      }
        | null;
     lastRestore?:   | {
        at: string | null;
        backupId: string | null;
        message: string | null;
        rtoSeconds: number | null;
        status: "failed" | "unknown" | "ok";
      }
        | null;
     lastVerify:   | {
        actualObjects: number | null;
        at: string | null;
        message?: string;
        objects: number | null;
        remoteDir: string | null;
        status: "failed" | "unknown" | "ok";
      }
        | null;
     lastVerifyFailure?:   | {
        at: string | null;
        message: string | null;
        remoteDir: string | null;
      }
        | null;
     retention: {
        days: number;
        keep?: number;
     };
     rpoHours: number | null;
   }
     | null;
  certificate:   | {
     daysLeft: number | null;
     domain: string;
     lastCheckedAt: string | null;
     message?: string | null;
     mode?: "acme" | "internal-ca" | null;
     notAfter: string | null;
     status: "failed" | "warning" | "unknown" | "ok" | "not-enabled";
   }
     | null;
  generatedAt: string;
  releases:   | {
     cdnBase: string | null;
     current: string | null;
     items: {
        bytes: number | null;
        cdnBase: string | null;
        createdAt: string | null;
        current: boolean;
        fileCount: number | null;
        indexSha256: string | null;
        version: string;
     }[];
     previous: string | null;
     retention: {
        days: number;
        releases: number;
     };
     updatedAt: string | null;
   }
     | null;
  system:   | {
     cdn?:   | {
        checkedAt: string | null;
        enabled: boolean;
        message: string | null;
        status: "failed" | "unknown" | "ok";
      }
        | null;
     ci:   | {
        at: string | null;
        lastResult: "failed" | "success" | "unknown";
        lastSha: string | null;
        tag: string | null;
      }
        | null;
     deploy?:   | {
        at: string | null;
        failureReason: string | null;
        result: "failed" | "success" | "unknown";
        sha: string | null;
        tag: string | null;
      }
        | null;
     deployHistory?: {
        at: string | null;
        failureReason: string | null;
        result: "failed" | "success" | "unknown";
        sha: string | null;
        tag: string | null;
     }[];
     diskAvailableBytes: number;
     diskUsedPercent: number;
     doctor?:   | {
        checkedAt: string | null;
        failingChecks: number;
        message: string | null;
        status: "failed" | "warning" | "unknown" | "ok";
      }
        | null;
     maintenance?:   | {
        active: boolean;
        reason: string | null;
        since: string | null;
      }
        | null;
     services?: {
        checkedAt: string | null;
        message: string | null;
        name: string;
        status: "failed" | "unknown" | "ok";
     }[];
     timers: {
        active: boolean;
        nextRun: string | null;
        unit: string;
     }[];
   }
     | null;
  warnings: string[];
}>;
```

读取并映射运维中心聚合状态（各区块独立降级，不抛 500）。

#### Returns

`Promise`\<\{
  `actions`:   \| \{
     `pending`: `number`;
     `recent`: \{
        `action`: `"backup"` \| `"verify"` \| `"gc"` \| `"cert-renew"`;
        `finishedAt`: `string` \| `null`;
        `message`: `string` \| `null`;
        `requestedAt`: `string`;
        `requestId`: `string`;
        `status`: `"queued"` \| `"running"` \| `"failed"` \| `"succeeded"`;
     \}[];
     `running?`: \{
        `action`: `"backup"` \| `"verify"` \| `"gc"` \| `"cert-renew"`;
        `requestedAt`: `string`;
        `requestedBy`: `string` \| `null`;
        `requestId`: `string`;
        `startedAt`: `string` \| `null`;
        `status`: `"queued"` \| `"running"` \| `"failed"` \| `"succeeded"`;
     \}[];
   \}
     \| `null`;
  `backup`:   \| \{
     `authority?`: `"oss"` \| `"local-archive-deviation"`;
     `history?`: \{
        `at`: `string` \| `null`;
        `backupId`: `string` \| `null`;
        `dbBytes`: `number` \| `null`;
        `mediaFiles`: `number` \| `null`;
        `remoteDir`: `string` \| `null`;
        `status`: `"failed"` \| `"unknown"` \| `"ok"`;
        `verified`: `boolean`;
     \}[];
     `lastBackup`:   \| \{
        `at`: `string` \| `null`;
        `dbBytes`: `number` \| `null`;
        `dbSha256`: `string` \| `null`;
        `error?`: `string`;
        `label`: `string` \| `null`;
        `mediaBytes`: `number` \| `null`;
        `mediaFiles`: `number` \| `null`;
        `ossBytes`: `number` \| `null`;
        `ossObjects`: `number` \| `null`;
        `remoteDir`: `string` \| `null`;
        `status`: `"failed"` \| `"unknown"` \| `"ok"`;
        `verified`: `boolean`;
      \}
        \| `null`;
     `lastDrill`:   \| \{
        `at`: `string` \| `null`;
        `counts`: `Record`\<`string`, `number`\>;
        `message?`: `string`;
        `rtoSeconds`: `number` \| `null`;
        `status`: `"failed"` \| `"unknown"` \| `"ok"`;
        `thawSeconds`: `number` \| `null`;
      \}
        \| `null`;
     `lastFailure?`:   \| \{
        `at`: `string` \| `null`;
        `message`: `string` \| `null`;
      \}
        \| `null`;
     `lastRestore?`:   \| \{
        `at`: `string` \| `null`;
        `backupId`: `string` \| `null`;
        `message`: `string` \| `null`;
        `rtoSeconds`: `number` \| `null`;
        `status`: `"failed"` \| `"unknown"` \| `"ok"`;
      \}
        \| `null`;
     `lastVerify`:   \| \{
        `actualObjects`: `number` \| `null`;
        `at`: `string` \| `null`;
        `message?`: `string`;
        `objects`: `number` \| `null`;
        `remoteDir`: `string` \| `null`;
        `status`: `"failed"` \| `"unknown"` \| `"ok"`;
      \}
        \| `null`;
     `lastVerifyFailure?`:   \| \{
        `at`: `string` \| `null`;
        `message`: `string` \| `null`;
        `remoteDir`: `string` \| `null`;
      \}
        \| `null`;
     `retention`: \{
        `days`: `number`;
        `keep?`: `number`;
     \};
     `rpoHours`: `number` \| `null`;
   \}
     \| `null`;
  `certificate`:   \| \{
     `daysLeft`: `number` \| `null`;
     `domain`: `string`;
     `lastCheckedAt`: `string` \| `null`;
     `message?`: `string` \| `null`;
     `mode?`: `"acme"` \| `"internal-ca"` \| `null`;
     `notAfter`: `string` \| `null`;
     `status`: `"failed"` \| `"warning"` \| `"unknown"` \| `"ok"` \| `"not-enabled"`;
   \}
     \| `null`;
  `generatedAt`: `string`;
  `releases`:   \| \{
     `cdnBase`: `string` \| `null`;
     `current`: `string` \| `null`;
     `items`: \{
        `bytes`: `number` \| `null`;
        `cdnBase`: `string` \| `null`;
        `createdAt`: `string` \| `null`;
        `current`: `boolean`;
        `fileCount`: `number` \| `null`;
        `indexSha256`: `string` \| `null`;
        `version`: `string`;
     \}[];
     `previous`: `string` \| `null`;
     `retention`: \{
        `days`: `number`;
        `releases`: `number`;
     \};
     `updatedAt`: `string` \| `null`;
   \}
     \| `null`;
  `system`:   \| \{
     `cdn?`:   \| \{
        `checkedAt`: `string` \| `null`;
        `enabled`: `boolean`;
        `message`: `string` \| `null`;
        `status`: `"failed"` \| `"unknown"` \| `"ok"`;
      \}
        \| `null`;
     `ci`:   \| \{
        `at`: `string` \| `null`;
        `lastResult`: `"failed"` \| `"success"` \| `"unknown"`;
        `lastSha`: `string` \| `null`;
        `tag`: `string` \| `null`;
      \}
        \| `null`;
     `deploy?`:   \| \{
        `at`: `string` \| `null`;
        `failureReason`: `string` \| `null`;
        `result`: `"failed"` \| `"success"` \| `"unknown"`;
        `sha`: `string` \| `null`;
        `tag`: `string` \| `null`;
      \}
        \| `null`;
     `deployHistory?`: \{
        `at`: `string` \| `null`;
        `failureReason`: `string` \| `null`;
        `result`: `"failed"` \| `"success"` \| `"unknown"`;
        `sha`: `string` \| `null`;
        `tag`: `string` \| `null`;
     \}[];
     `diskAvailableBytes`: `number`;
     `diskUsedPercent`: `number`;
     `doctor?`:   \| \{
        `checkedAt`: `string` \| `null`;
        `failingChecks`: `number`;
        `message`: `string` \| `null`;
        `status`: `"failed"` \| `"warning"` \| `"unknown"` \| `"ok"`;
      \}
        \| `null`;
     `maintenance?`:   \| \{
        `active`: `boolean`;
        `reason`: `string` \| `null`;
        `since`: `string` \| `null`;
      \}
        \| `null`;
     `services?`: \{
        `checkedAt`: `string` \| `null`;
        `message`: `string` \| `null`;
        `name`: `string`;
        `status`: `"failed"` \| `"unknown"` \| `"ok"`;
     \}[];
     `timers`: \{
        `active`: `boolean`;
        `nextRun`: `string` \| `null`;
        `unit`: `string`;
     \}[];
   \}
     \| `null`;
  `warnings`: `string`[];
\}\>

契约 `AdminOpsStatus`。
