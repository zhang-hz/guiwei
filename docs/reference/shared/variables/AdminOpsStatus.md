# Variable: AdminOpsStatus

```ts
const AdminOpsStatus: ZodObject<{
  actions: ZodNullable<ZodObject<{
     pending: ZodNumber;
     recent: ZodArray<ZodObject<{
        action: ZodEnum<{
           backup: "backup";
           "cert-renew": "cert-renew";
           gc: "gc";
           verify: "verify";
        }>;
        finishedAt: ZodNullable<ZodISODateTime>;
        message: ZodNullable<ZodString>;
        requestedAt: ZodISODateTime;
        requestId: ZodUUID;
        status: ZodEnum<{
           failed: "failed";
           queued: "queued";
           running: "running";
           succeeded: "succeeded";
        }>;
     }, $strip>>;
     running: ZodOptional<ZodArray<ZodObject<{
        action: ZodEnum<{
           backup: ...;
           "cert-renew": ...;
           gc: ...;
           verify: ...;
        }>;
        requestedAt: ZodISODateTime;
        requestedBy: ZodNullable<ZodString>;
        requestId: ZodUUID;
        startedAt: ZodNullable<ZodISODateTime>;
        status: ZodEnum<{
           failed: ...;
           queued: ...;
           running: ...;
           succeeded: ...;
        }>;
     }, $strip>>>;
  }, $strip>>;
  backup: ZodNullable<ZodObject<{
     authority: ZodOptional<ZodEnum<{
        "local-archive-deviation": "local-archive-deviation";
        oss: "oss";
     }>>;
     history: ZodOptional<ZodArray<ZodObject<{
        at: ZodNullable<ZodISODateTime>;
        backupId: ZodNullable<ZodString>;
        dbBytes: ZodNullable<ZodNumber>;
        mediaFiles: ZodNullable<ZodNumber>;
        remoteDir: ZodNullable<ZodString>;
        status: ZodEnum<{
           failed: ...;
           ok: ...;
           unknown: ...;
        }>;
        verified: ZodBoolean;
     }, $strip>>>;
     lastBackup: ZodNullable<ZodObject<{
        at: ZodNullable<ZodISODateTime>;
        dbBytes: ZodNullable<ZodNumber>;
        dbSha256: ZodNullable<ZodString>;
        error: ZodOptional<ZodString>;
        label: ZodNullable<ZodString>;
        mediaBytes: ZodNullable<ZodNumber>;
        mediaFiles: ZodNullable<ZodNumber>;
        ossBytes: ZodNullable<ZodNumber>;
        ossObjects: ZodNullable<ZodNumber>;
        remoteDir: ZodNullable<ZodString>;
        status: ZodEnum<{
           failed: "failed";
           ok: "ok";
           unknown: "unknown";
        }>;
        verified: ZodBoolean;
     }, $strip>>;
     lastDrill: ZodNullable<ZodObject<{
        at: ZodNullable<ZodISODateTime>;
        counts: ZodRecord<ZodString, ZodNumber>;
        message: ZodOptional<ZodString>;
        rtoSeconds: ZodNullable<ZodNumber>;
        status: ZodEnum<{
           failed: "failed";
           ok: "ok";
           unknown: "unknown";
        }>;
        thawSeconds: ZodNullable<ZodNumber>;
     }, $strip>>;
     lastFailure: ZodOptional<ZodNullable<ZodObject<{
        at: ZodNullable<ZodISODateTime>;
        message: ZodNullable<ZodString>;
     }, $strip>>>;
     lastRestore: ZodOptional<ZodNullable<ZodObject<{
        at: ZodNullable<ZodISODateTime>;
        backupId: ZodNullable<ZodString>;
        message: ZodNullable<ZodString>;
        rtoSeconds: ZodNullable<ZodNumber>;
        status: ZodEnum<{
           failed: ...;
           ok: ...;
           unknown: ...;
        }>;
     }, $strip>>>;
     lastVerify: ZodNullable<ZodObject<{
        actualObjects: ZodNullable<ZodNumber>;
        at: ZodNullable<ZodISODateTime>;
        message: ZodOptional<ZodString>;
        objects: ZodNullable<ZodNumber>;
        remoteDir: ZodNullable<ZodString>;
        status: ZodEnum<{
           failed: "failed";
           ok: "ok";
           unknown: "unknown";
        }>;
     }, $strip>>;
     lastVerifyFailure: ZodOptional<ZodNullable<ZodObject<{
        at: ZodNullable<ZodISODateTime>;
        message: ZodNullable<ZodString>;
        remoteDir: ZodNullable<ZodString>;
     }, $strip>>>;
     retention: ZodObject<{
        days: ZodNumber;
        keep: ZodOptional<ZodNumber>;
     }, $strip>;
     rpoHours: ZodNullable<ZodNumber>;
  }, $strip>>;
  certificate: ZodNullable<ZodObject<{
     daysLeft: ZodNullable<ZodNumber>;
     domain: ZodString;
     lastCheckedAt: ZodNullable<ZodISODateTime>;
     message: ZodOptional<ZodNullable<ZodString>>;
     mode: ZodOptional<ZodNullable<ZodEnum<{
        acme: "acme";
        "internal-ca": "internal-ca";
     }>>>;
     notAfter: ZodNullable<ZodISODateTime>;
     status: ZodEnum<{
        failed: "failed";
        "not-enabled": "not-enabled";
        ok: "ok";
        unknown: "unknown";
        warning: "warning";
     }>;
  }, $strip>>;
  generatedAt: ZodISODateTime;
  releases: ZodNullable<ZodObject<{
     cdnBase: ZodNullable<ZodString>;
     current: ZodNullable<ZodString>;
     items: ZodArray<ZodObject<{
        bytes: ZodNullable<ZodNumber>;
        cdnBase: ZodNullable<ZodString>;
        createdAt: ZodNullable<ZodISODateTime>;
        current: ZodBoolean;
        fileCount: ZodNullable<ZodNumber>;
        indexSha256: ZodNullable<ZodString>;
        version: ZodString;
     }, $strip>>;
     previous: ZodNullable<ZodString>;
     retention: ZodObject<{
        days: ZodNumber;
        releases: ZodNumber;
     }, $strip>;
     updatedAt: ZodNullable<ZodISODateTime>;
  }, $strip>>;
  system: ZodNullable<ZodObject<{
     cdn: ZodOptional<ZodNullable<ZodObject<{
        checkedAt: ZodNullable<ZodISODateTime>;
        enabled: ZodBoolean;
        message: ZodNullable<ZodString>;
        status: ZodEnum<{
           failed: ...;
           ok: ...;
           unknown: ...;
        }>;
     }, $strip>>>;
     ci: ZodNullable<ZodObject<{
        at: ZodNullable<ZodISODateTime>;
        lastResult: ZodEnum<{
           failed: "failed";
           success: "success";
           unknown: "unknown";
        }>;
        lastSha: ZodNullable<ZodString>;
        tag: ZodNullable<ZodString>;
     }, $strip>>;
     deploy: ZodOptional<ZodNullable<ZodObject<{
        at: ZodNullable<ZodISODateTime>;
        failureReason: ZodNullable<ZodString>;
        result: ZodEnum<{
           failed: ...;
           success: ...;
           unknown: ...;
        }>;
        sha: ZodNullable<ZodString>;
        tag: ZodNullable<ZodString>;
     }, $strip>>>;
     deployHistory: ZodOptional<ZodArray<ZodObject<{
        at: ZodNullable<ZodISODateTime>;
        failureReason: ZodNullable<ZodString>;
        result: ZodEnum<{
           failed: ...;
           success: ...;
           unknown: ...;
        }>;
        sha: ZodNullable<ZodString>;
        tag: ZodNullable<ZodString>;
     }, $strip>>>;
     diskAvailableBytes: ZodNumber;
     diskUsedPercent: ZodNumber;
     doctor: ZodOptional<ZodNullable<ZodObject<{
        checkedAt: ZodNullable<ZodISODateTime>;
        failingChecks: ZodNumber;
        message: ZodNullable<ZodString>;
        status: ZodEnum<{
           failed: ...;
           ok: ...;
           unknown: ...;
           warning: ...;
        }>;
     }, $strip>>>;
     maintenance: ZodOptional<ZodNullable<ZodObject<{
        active: ZodBoolean;
        reason: ZodNullable<ZodString>;
        since: ZodNullable<ZodISODateTime>;
     }, $strip>>>;
     services: ZodOptional<ZodArray<ZodObject<{
        checkedAt: ZodNullable<ZodISODateTime>;
        message: ZodNullable<ZodString>;
        name: ZodString;
        status: ZodEnum<{
           failed: ...;
           ok: ...;
           unknown: ...;
        }>;
     }, $strip>>>;
     timers: ZodArray<ZodObject<{
        active: ZodBoolean;
        nextRun: ZodNullable<ZodISODateTime>;
        unit: ZodString;
     }, $strip>>;
  }, $strip>>;
  warnings: ZodArray<ZodString>;
}, $strip>;
```

运维中心聚合状态（owner/admin 只读）。

端点引用：`GET /admin/ops/status`。数据来自 host `ops status --write` 生成的只读状态文件；
各区块独立降级：状态文件缺失/字段非法时对应区块为 `null`，原因写入 `warnings`（中文），
**不返回 500、不暴露主机路径/密钥/备份凭据**。
