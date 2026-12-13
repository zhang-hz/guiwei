# Function: loadMigrations()

```ts
function loadMigrations(directory?: string): Promise<MigrationFile[]>;
```

读取迁移目录并校验文件名/版本唯一性。

## Parameters

### directory?

`string` = `MIGRATIONS_DIRECTORY`

迁移目录；缺省 [MIGRATIONS\_DIRECTORY](../variables/MIGRATIONS_DIRECTORY.md)。

## Returns

`Promise`\<[`MigrationFile`](../interfaces/MigrationFile.md)[]\>

按版本升序排列的迁移文件列表。

## Throws

[MigrationError](../classes/MigrationError.md) 文件名不合规、版本重复或目录不可读时抛出。
