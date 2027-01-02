/**
 * 媒体引用保护的共享 SQL 谓词（`files` 主表别名固定为 `f`）。
 *
 * 职责：把「文件是否仍被业务引用」的精确口径集中到一处，供引用对账、软删、物理回收与
 * WebP 历史迁移复用；避免各清理路径各自遗漏展示类图片、派生图或迁移保留文件。
 *
 * 边界：
 * - 只产出 SQL 谓词文本，不执行查询、不决定事务边界；
 * - 不覆盖文件访问鉴权与公开路由白名单（见 file-access-service.ts）；
 * - 模型表直接引用（`clay_models.cover_file_id`、revision 数组等）仍由各自模块的
 *   `file_refs` 表达；本谓词只补齐展示类业务指针与派生关系。
 *
 * 依赖方向：仅被 media 模块仓库与迁移服务拼接到参数化 SQL；不反向依赖上层模块。
 *
 * 关键不变量：
 * - 引用保护优先：只要任一展示业务指针、`file_refs`、已应用的迁移记录或存活源文件的派生
 *   指针仍指向该文件，清理路径就不得软删；
 * - 即时解除引用（`releaseRef`）使用 {@link FILE_RELEASE_GUARD_SQL}：物品照片由同一事务
 *   内即将删除的 `item_photos` 行与 `file_refs` 表达，即时判定只看 `file_refs`、封面直接
 *   指针、迁移保留与派生关系；对账/GC 使用 {@link FILE_LIVE_REFERENCE_SQL} 补齐
 *   `item_photos` 漂移保护；
 * - 迁移记录只保护 `applied` 的旧文件；`failed`/`skipped` 仍依赖当前业务引用保护；
 * - 派生图在源文件存活时受保护；源文件软删后派生图进入正常回收宽限期。
 */

/** 展示类 `file_refs.owner_type` 词表（与 0037 的 CHECK 词表子集一致）。 */
export const DISPLAY_FILE_OWNER_TYPES = ['item', 'item_photo', 'cabinet', 'room', 'user_avatar'] as const;

/**
 * 文件被当前展示业务指针或展示类 `file_refs` 引用的 SQL 谓词。
 *
 * @remarks 使用方必须把 `files` 别名固定为 `f`；本谓词不包含派生图、迁移保留与模型引用。
 */
export const FILE_DISPLAY_REFERENCE_SQL = `(
  EXISTS (SELECT 1 FROM file_refs fr WHERE fr.file_id = f.id AND fr.owner_type IN ('item', 'item_photo', 'cabinet', 'room', 'user_avatar'))
  OR EXISTS (SELECT 1 FROM item_photos p WHERE p.file_id = f.id)
  OR EXISTS (SELECT 1 FROM rooms r WHERE r.cover_file_id = f.id)
  OR EXISTS (SELECT 1 FROM cabinets c WHERE c.cover_file_id = f.id)
  OR EXISTS (SELECT 1 FROM users u WHERE u.avatar_file_id = f.id)
)`;

/**
 * 即时解除引用（`releaseRef`）时的保留谓词。
 *
 * @remarks 不包含 `item_photos`：物品删除/回收站清理在同一事务内先解除 `file_refs`、后删除
 * `item_photos`，若此处检查 `item_photos` 会把「即将删除的照片行」误判为仍被引用而阻止
 * 软删。物品照片的即时保护由调用方维护的 `file_refs` 表达；对账/GC 仍用
 * {@link FILE_LIVE_REFERENCE_SQL} 覆盖 `item_photos` 漂移。
 */
export const FILE_RELEASE_GUARD_SQL = `(
  EXISTS (SELECT 1 FROM file_refs r WHERE r.file_id = f.id)
  OR EXISTS (SELECT 1 FROM rooms r WHERE r.cover_file_id = f.id)
  OR EXISTS (SELECT 1 FROM cabinets c WHERE c.cover_file_id = f.id)
  OR EXISTS (SELECT 1 FROM users u WHERE u.avatar_file_id = f.id)
  OR EXISTS (
    SELECT 1 FROM media_file_migrations m
     WHERE m.old_file_id = f.id AND m.status = 'applied'
  )
  OR EXISTS (
    SELECT 1 FROM files src
     WHERE src.state = 'committed' AND src.deleted_at IS NULL
       AND (src.meta->'derivatives'->>'displayFileId' = f.id::text
         OR src.meta->'derivatives'->>'thumbFileId' = f.id::text)
  )
  OR EXISTS (
    SELECT 1 FROM files src
     WHERE src.id::text = f.meta->>'sourceFileId'
       AND src.state = 'committed' AND src.deleted_at IS NULL
  )
)`;

/**
 * 文件仍被任何当前业务引用或保留规则保护的 SQL 谓词。
 *
 * @remarks 用于引用对账、即时软删与物理回收候选过滤；使用方必须把 `files` 别名固定为 `f`。
 * 除展示业务指针外，还包含全部 `file_refs`、已应用的 WebP 迁移旧文件、存活源文件的
 * `meta.derivatives` 指针以及派生文件自身的 `meta.sourceFileId` 归属。
 */
export const FILE_LIVE_REFERENCE_SQL = `(
  EXISTS (SELECT 1 FROM file_refs r WHERE r.file_id = f.id)
  OR EXISTS (SELECT 1 FROM item_photos p WHERE p.file_id = f.id)
  OR EXISTS (SELECT 1 FROM rooms r WHERE r.cover_file_id = f.id)
  OR EXISTS (SELECT 1 FROM cabinets c WHERE c.cover_file_id = f.id)
  OR EXISTS (SELECT 1 FROM users u WHERE u.avatar_file_id = f.id)
  OR EXISTS (
    SELECT 1 FROM media_file_migrations m
     WHERE m.old_file_id = f.id AND m.status = 'applied'
  )
  OR EXISTS (
    SELECT 1 FROM files src
     WHERE src.state = 'committed' AND src.deleted_at IS NULL
       AND (src.meta->'derivatives'->>'displayFileId' = f.id::text
         OR src.meta->'derivatives'->>'thumbFileId' = f.id::text)
  )
  OR EXISTS (
    SELECT 1 FROM files src
     WHERE src.id::text = f.meta->>'sourceFileId'
       AND src.state = 'committed' AND src.deleted_at IS NULL
  )
)`;

/**
 * 历史条码商品图的来源证据 SQL 谓词。
 *
 * @remarks 新导入写入 `files.source='catalog_barcode'` 与 `meta.barcodeSource=true`；历史行只能
 * 依靠固定归档文件名 `product-image.{jpg,png,webp,avif}` 识别（创建该文件的唯一服务端导入
 * 路径）。识别不到的异常行由迁移报告列出，不据此猜测为条码图。
 */
export const FILE_BARCODE_EVIDENCE_SQL = `(
  f.source = 'catalog_barcode'
  OR COALESCE(f.meta->>'barcodeSource', '') = 'true'
  OR COALESCE(f.original_name, '') ~ '^product-image\\.(jpg|jpeg|png|webp|avif)$'
)`;
