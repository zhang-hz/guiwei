/**
 * 域 schema 的 OpenAPI 组件注册项（第一批：auth/family/rooms/spaces/cabinets/containers/items/inventory）。
 *
 * 职责：把 `schemas/*` 的域 DTO 登记为 `components.schemas`；组件名与 TS 导出名一致，
 * 端点注册项只通过名称引用，禁止内联 DTO。
 *
 * 权威文档：ADR-150；`docs/architecture/implementation/data-and-api.md` §7.1–§7.7。
 *
 * 约束：新增域 schema 必须在本文件登记；未登记的 schema 被端点引用时构建会失败。
 */
import type { OpenApiSchemaRegistration } from './types.js';

import * as auth from '../schemas/auth.js';
import * as cabinets from '../schemas/cabinets.js';
import * as containers from '../schemas/containers.js';
import * as family from '../schemas/family.js';
import * as inventory from '../schemas/inventory.js';
import * as items from '../schemas/items.js';
import * as taxonomy from '../schemas/taxonomy.js';
import * as rooms from '../schemas/rooms.js';
import * as spaces from '../schemas/spaces.js';

/** 认证域组件。 */
const AUTH_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'RegisterBeginRequest', schema: auth.RegisterBeginRequest, description: '注册开始请求' },
  { name: 'RegisterBeginResponse', schema: auth.RegisterBeginResponse, description: '注册开始响应（WebAuthn 选项）' },
  { name: 'RegisterFinishRequest', schema: auth.RegisterFinishRequest, description: '注册完成请求' },
  { name: 'InviteAcceptRequest', schema: auth.InviteAcceptRequest, description: '受邀接受请求' },
  { name: 'PasskeyBeginRequest', schema: auth.PasskeyBeginRequest, description: 'Passkey 登录开始请求' },
  { name: 'PasskeyBeginResponse', schema: auth.PasskeyBeginResponse, description: 'Passkey 登录开始响应' },
  { name: 'PasskeyFinishRequest', schema: auth.PasskeyFinishRequest, description: 'Passkey 登录完成请求' },
  { name: 'PasswordLoginRequest', schema: auth.PasswordLoginRequest, description: '密码登录请求' },
  { name: 'RecoveryChangeRequest', schema: auth.RecoveryChangeRequest, description: '恢复码换新密码请求' },
  { name: 'RecoveryPasskeyBeginRequest', schema: auth.RecoveryPasskeyBeginRequest, description: '恢复码换新 Passkey 开始请求' },
  { name: 'RecoveryPasskeyBeginResponse', schema: auth.RecoveryPasskeyBeginResponse, description: '恢复码换新 Passkey 开始响应（purpose=recovery 的挑战）' },
  { name: 'RecoveryCodesResponse', schema: auth.RecoveryCodesResponse, description: '恢复码响应（明文仅一次）' },
  { name: 'SessionResponse', schema: auth.SessionResponse, description: '会话响应' },
  { name: 'SessionListResponse', schema: auth.SessionListResponse, description: '会话列表响应' },
  { name: 'InvitePreviewResponse', schema: auth.InvitePreviewResponse, description: '邀请预览响应' },
  { name: 'InviteTokenParams', schema: auth.InviteTokenParams, description: '邀请 token 路径参数' },
  { name: 'SessionIdParams', schema: auth.SessionIdParams, description: '会话 id 路径参数' },
  { name: 'ChangePasswordRequest', schema: auth.ChangePasswordRequest, description: '修改密码请求（当前密码/恢复码/step-up 三选一）' },
  { name: 'AccountResponse', schema: auth.AccountResponse, description: '账号摘要（用户名/密码/Passkey/会话/恢复/step-up）' },
  { name: 'AddPasskeyBeginRequest', schema: auth.AddPasskeyBeginRequest, description: '登录后添加 Passkey 开始请求' },
  { name: 'AddPasskeyBeginResponse', schema: auth.AddPasskeyBeginResponse, description: '登录后添加 Passkey 开始响应' },
  { name: 'AddPasskeyFinishRequest', schema: auth.AddPasskeyFinishRequest, description: '登录后添加 Passkey 完成请求' },
  { name: 'PasskeyResponse', schema: auth.PasskeyResponse, description: '单条 Passkey 变更响应' },
  { name: 'RenamePasskeyRequest', schema: auth.RenamePasskeyRequest, description: '重命名 Passkey 请求' },
  { name: 'StepUpBeginResponse', schema: auth.StepUpBeginResponse, description: 'Passkey step-up 开始响应' },
  { name: 'StepUpFinishRequest', schema: auth.StepUpFinishRequest, description: 'Passkey step-up 完成请求' },
  { name: 'StepUpFinishResponse', schema: auth.StepUpFinishResponse, description: 'Passkey step-up 完成响应' },
  { name: 'OpsRecoveryConsumeRequest', schema: auth.OpsRecoveryConsumeRequest, description: '运维一次性恢复令牌兑换请求' },
  { name: 'PasskeySummary', schema: auth.PasskeySummary, description: 'Passkey 凭证摘要（不含公钥）' },
  { name: 'PasskeyListResponse', schema: auth.PasskeyListResponse, description: 'Passkey 列表响应' },
  { name: 'PasskeyIdParams', schema: auth.PasskeyIdParams, description: 'Passkey id 路径参数' },
  { name: 'DeletePasskeyQuery', schema: auth.DeletePasskeyQuery, description: '撤销 Passkey 查询参数（最后凭证需恢复码）' },
  { name: 'RevokeAllSessionsRequest', schema: auth.RevokeAllSessionsRequest, description: '登出全部设备请求' },
  { name: 'SessionRevokeAllResponse', schema: auth.SessionRevokeAllResponse, description: '登出全部设备响应' },
  { name: 'RotateRecoveryCodesRequest', schema: auth.RotateRecoveryCodesRequest, description: '恢复码轮换请求（密码/恢复码二选一）' },
  { name: 'PairStartRequest', schema: auth.PairStartRequest, description: '开始手机扫码配对请求' },
  { name: 'PairStartResponse', schema: auth.PairStartResponse, description: '开始手机扫码配对响应（二维码与轮询凭证）' },
  { name: 'PairStatusParams', schema: auth.PairStatusParams, description: '配对票据 id 路径参数' },
  { name: 'PairPendingResponse', schema: auth.PairPendingResponse, description: 'PC 轮询待批准响应' },
  { name: 'PairPcContext', schema: auth.PairPcContext, description: '手机上展示的 PC 上下文' },
  { name: 'PairInspectRequest', schema: auth.PairInspectRequest, description: '手机校验二维码请求' },
  { name: 'PairInspectResponse', schema: auth.PairInspectResponse, description: '手机校验二维码响应（含 step-up 选项）' },
  { name: 'PairApproveRequest', schema: auth.PairApproveRequest, description: '手机批准登录请求（UV step-up 断言）' },
  { name: 'PairApproveResponse', schema: auth.PairApproveResponse, description: '手机批准登录响应' },
  { name: 'PairDenyRequest', schema: auth.PairDenyRequest, description: '手机拒绝登录请求' },
];

/** 家庭域组件。 */
const FAMILY_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'FamilySettings', schema: family.FamilySettings, description: '家庭设置（families.settings）' },
  { name: 'FamilySettingsPartial', schema: family.FamilySettingsPartial, description: '家庭设置部分更新' },
  { name: 'CreateFamilyRequest', schema: family.CreateFamilyRequest, description: '创建家庭请求' },
  { name: 'Family', schema: family.Family, description: '家庭 DTO（FamilyResponse.family）' },
  { name: 'FamilyResponse', schema: family.FamilyResponse, description: '家庭详情响应' },
  { name: 'PatchFamilyRequest', schema: family.PatchFamilyRequest, description: 'PATCH 家庭请求' },
  { name: 'Member', schema: family.Member, description: '家庭成员' },
  { name: 'MemberListResponse', schema: family.MemberListResponse, description: '成员列表响应' },
  { name: 'MemberResponse', schema: family.MemberResponse, description: '成员响应' },
  { name: 'PatchMemberRequest', schema: family.PatchMemberRequest, description: 'PATCH 成员请求' },
  { name: 'MemberIdParams', schema: family.MemberIdParams, description: '成员 id 路径参数' },
  { name: 'CreateInvitationRequest', schema: family.CreateInvitationRequest, description: '创建邀请请求' },
  { name: 'Invitation', schema: family.Invitation, description: '邀请条目' },
  { name: 'InvitationCreatedResponse', schema: family.InvitationCreatedResponse, description: '创建邀请响应' },
  { name: 'InvitationListQuery', schema: family.InvitationListQuery, description: '邀请列表查询参数（默认待处理）' },
  { name: 'InvitationListResponse', schema: family.InvitationListResponse, description: '邀请列表响应（含待处理/总数摘要）' },
  { name: 'InvitationIdParams', schema: family.InvitationIdParams, description: '邀请 id 路径参数' },
  { name: 'TransferOwnerRequest', schema: family.TransferOwnerRequest, description: '所有权转移请求（兼容别名，已废弃）' },
  { name: 'OwnershipTransferRequest', schema: family.OwnershipTransferRequest, description: '所有权转移请求（新端点，targetMemberId）' },
  { name: 'DeletionRequestResponse', schema: family.DeletionRequestResponse, description: '家庭注销请求响应' },
  { name: 'ExportFamilyRequest', schema: family.ExportFamilyRequest, description: '家庭导出请求' },
  { name: 'ExportJobResponse', schema: family.ExportJobResponse, description: '导出任务状态响应' },
  { name: 'ExportJobIdParams', schema: family.ExportJobIdParams, description: '导出任务 id 路径参数' },
  { name: 'PreferencesResponse', schema: family.PreferencesResponse, description: '成员偏好响应' },
  { name: 'PatchPreferencesRequest', schema: family.PatchPreferencesRequest, description: 'PATCH 成员偏好请求' },
];

/** 房间域组件。 */
const ROOM_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'RoomsQuery', schema: rooms.RoomsQuery, description: '房间列表查询参数' },
  { name: 'RoomWriteRequest', schema: rooms.RoomWriteRequest, description: '创建/写入房间请求' },
  { name: 'RoomPatchRequest', schema: rooms.RoomPatchRequest, description: 'PATCH 房间请求' },
  { name: 'Room', schema: rooms.Room, description: '房间 DTO' },
  { name: 'RoomListResponse', schema: rooms.RoomListResponse, description: '房间列表响应' },
  { name: 'RoomResponse', schema: rooms.RoomResponse, description: '房间响应' },
  { name: 'RoomIdParams', schema: rooms.RoomIdParams, description: '房间 id 路径参数' },
  { name: 'ReorderRequest', schema: rooms.ReorderRequest, description: '整组重排请求' },
];

/** 格位与空间共享组件。 */
const SPACE_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'CellDTO', schema: spaces.CellDTO, description: '格位 DTO（容量只展示）' },
  { name: 'ContainerDTO', schema: spaces.ContainerDTO, description: '收纳盒 DTO' },
  { name: 'ContainersQuery', schema: spaces.ContainersQuery, description: '容器列表查询参数' },
  { name: 'CellKeyParams', schema: spaces.CellKeyParams, description: 'cellKey 路径参数' },
];

/** 柜体域组件。 */
const CABINET_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'CabinetsQuery', schema: cabinets.CabinetsQuery, description: '柜体列表查询参数' },
  { name: 'CabinetIdParams', schema: cabinets.CabinetIdParams, description: '柜体 id 路径参数' },
  { name: 'CabinetDTO', schema: cabinets.CabinetDTO, description: '柜体 DTO' },
  { name: 'CabinetResponse', schema: cabinets.CabinetResponse, description: '柜体响应' },
  { name: 'CabinetListResponse', schema: cabinets.CabinetListResponse, description: '柜体列表响应' },
  { name: 'CabinetWriteRequest', schema: cabinets.CabinetWriteRequest, description: '创建柜体请求' },
  { name: 'CabinetPatchRequest', schema: cabinets.CabinetPatchRequest, description: 'PATCH 柜体请求' },
  { name: 'DeleteCabinetQuery', schema: cabinets.DeleteCabinetQuery, description: '删除柜体查询参数' },
  { name: 'CabinetDeleteResponse', schema: cabinets.CabinetDeleteResponse, description: '删除柜体响应' },
  { name: 'CabinetRestoreResponse', schema: cabinets.CabinetRestoreResponse, description: '恢复柜体响应' },
  { name: 'CopyCabinetRequest', schema: cabinets.CopyCabinetRequest, description: '复制柜体请求' },
  { name: 'SceneQuery', schema: cabinets.SceneQuery, description: '场景查询参数' },
  { name: 'SceneResponse', schema: cabinets.SceneResponse, description: '完整场景响应' },
  { name: 'SceneSummaryResponse', schema: cabinets.SceneSummaryResponse, description: '场景摘要响应' },
  { name: 'StructureValidateRequest', schema: cabinets.StructureValidateRequest, description: '结构校验请求' },
  { name: 'StructureValidateResponse', schema: cabinets.StructureValidateResponse, description: '结构校验响应' },
  { name: 'StructureApplyRequest', schema: cabinets.StructureApplyRequest, description: '结构应用请求' },
  { name: 'StructureApplyResponse', schema: cabinets.StructureApplyResponse, description: '结构应用响应' },
  { name: 'RevisionSummary', schema: cabinets.RevisionSummary, description: '结构修订摘要' },
  { name: 'RevisionListResponse', schema: cabinets.RevisionListResponse, description: '结构修订列表响应' },
  { name: 'CabinetItemsQuery', schema: cabinets.CabinetItemsQuery, description: '柜内物品分组查询参数' },
  { name: 'CabinetItemsGroup', schema: cabinets.CabinetItemsGroup, description: '柜内物品分组' },
  { name: 'CabinetItemsResponse', schema: cabinets.CabinetItemsResponse, description: '柜内物品分组响应' },
  { name: 'LocationsQuery', schema: cabinets.LocationsQuery, description: '位置树查询参数' },
  { name: 'LocationTreeResponse', schema: cabinets.LocationTreeResponse, description: '位置树响应' },
];

/** 容器域组件。 */
const CONTAINER_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'ContainerIdParams', schema: containers.ContainerIdParams, description: '容器 id 路径参数' },
  { name: 'CreateContainerRequest', schema: containers.CreateContainerRequest, description: '创建收纳盒请求' },
  { name: 'CreateContainerResponse', schema: containers.CreateContainerResponse, description: '创建收纳盒响应' },
  { name: 'PatchContainerRequest', schema: containers.PatchContainerRequest, description: 'PATCH 收纳盒请求' },
  { name: 'ContainerResponse', schema: containers.ContainerResponse, description: '收纳盒响应' },
  { name: 'ContainerListResponse', schema: containers.ContainerListResponse, description: '收纳盒列表响应' },
  { name: 'ReorderContainersRequest', schema: containers.ReorderContainersRequest, description: '顶层容器整组重排请求' },
  { name: 'PlacementRequest', schema: containers.PlacementRequest, description: '叠放坐标请求' },
  { name: 'MoveContainerRequest', schema: containers.MoveContainerRequest, description: '移动收纳盒请求' },
  { name: 'ContainerDeleteQuery', schema: containers.ContainerDeleteQuery, description: '删除收纳盒查询参数' },
  { name: 'ContainerDeleteResponse', schema: containers.ContainerDeleteResponse, description: '删除收纳盒响应' },
  { name: 'ContainerMoveResponse', schema: containers.ContainerMoveResponse, description: '移动收纳盒响应' },
  { name: 'ContainerDetailResponse', schema: containers.ContainerDetailResponse, description: '收纳盒详情响应' },
  { name: 'CellDetailResponse', schema: containers.CellDetailResponse, description: '格位详情响应' },
];

/** 物品域组件。 */
const ITEM_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'ItemPhoto', schema: items.ItemPhoto, description: '物品照片' },
  { name: 'ModelOverrides', schema: items.ModelOverrides, description: '模型覆盖参数' },
  { name: 'ItemModelRef', schema: items.ItemModelRef, description: '物品模型引用与解析状态' },
  { name: 'InventoryDTO', schema: items.InventoryDTO, description: '库存展示 DTO' },
  { name: 'LotDTO', schema: items.LotDTO, description: '批次 DTO' },
  { name: 'ItemTag', schema: items.ItemTag, description: '物品标签' },
  { name: 'ItemSpec', schema: items.ItemSpec, description: '物品规格条目' },
  { name: 'ItemDTO', schema: items.ItemDTO, description: '物品详情 DTO' },
  { name: 'ItemSummaryDTO', schema: items.ItemSummaryDTO, description: '物品摘要 DTO' },
  { name: 'ItemsQuery', schema: items.ItemsQuery, description: '物品列表查询参数' },
  { name: 'ItemListResponse', schema: items.ItemListResponse, description: '物品列表响应' },
  { name: 'ItemResponse', schema: items.ItemResponse, description: '物品详情响应' },
  { name: 'ItemDeleteResponse', schema: items.ItemDeleteResponse, description: '软删物品响应（含新 version，ADR-155）' },
  { name: 'CreateItemRequest', schema: items.CreateItemRequest, description: '创建物品请求' },
  { name: 'PatchItemRequest', schema: items.PatchItemRequest, description: 'PATCH 物品请求' },
  { name: 'MoveItemRequest', schema: items.MoveItemRequest, description: '移动物品请求' },
  { name: 'ItemMoveResponse', schema: items.ItemMoveResponse, description: '移动物品响应' },
  { name: 'SplitItemRequest', schema: items.SplitItemRequest, description: '集合拆分请求' },
  { name: 'SplitItemResponse', schema: items.SplitItemResponse, description: '集合拆分响应' },
  { name: 'FavoriteRequest', schema: items.FavoriteRequest, description: '收藏请求' },
  { name: 'FavoriteResponse', schema: items.FavoriteResponse, description: '收藏响应' },
  { name: 'BorrowRequest', schema: items.BorrowRequest, description: '借出请求（P1 边界）' },
  { name: 'BorrowRecordSummary', schema: items.BorrowRecordSummary, description: '借出记录摘要' },
  { name: 'BorrowResponse', schema: items.BorrowResponse, description: '借出响应（P1 边界）' },
  { name: 'ReturnRequest', schema: items.ReturnRequest, description: '归还请求（P1 边界）' },
  { name: 'ReturnResponse', schema: items.ReturnResponse, description: '归还响应（P1 边界）' },
  { name: 'ItemHistoryEventType', schema: items.ItemHistoryEventType, description: '物品历史事件类型' },
  { name: 'ItemHistoryEvent', schema: items.ItemHistoryEvent, description: '物品历史事件' },
  { name: 'HistoryQuery', schema: items.HistoryQuery, description: '物品历史查询参数' },
  { name: 'HistoryResponse', schema: items.HistoryResponse, description: '物品历史响应' },
  { name: 'AddPhotosRequest', schema: items.AddPhotosRequest, description: '添加照片请求' },
  { name: 'UpdatePhotoRequest', schema: items.UpdatePhotoRequest, description: '更新照片请求' },
  { name: 'PhotosResponse', schema: items.PhotosResponse, description: '照片列表响应' },
  { name: 'ItemIdParams', schema: items.ItemIdParams, description: '物品 id 路径参数' },
  { name: 'PhotoParams', schema: items.PhotoParams, description: '照片路径参数' },
  { name: 'PatchItemModelRequest', schema: items.PatchItemModelRequest, description: '绑定物品模型请求' },
  { name: 'ItemActiveBorrow', schema: items.ItemActiveBorrow, description: '物品当前借出状态' },
  { name: 'BorrowRecordStatusFilter', schema: items.BorrowRecordStatusFilter, description: '借还记录状态筛选' },
  { name: 'BorrowRecordsQuery', schema: items.BorrowRecordsQuery, description: '借还记录查询参数' },
  { name: 'BorrowRecordDTO', schema: items.BorrowRecordDTO, description: '借还记录列表条目' },
  { name: 'BorrowRecordsResponse', schema: items.BorrowRecordsResponse, description: '借还记录列表响应' },
];

/** 分类与标签目录组件（物品域实体化目录）。 */
const TAXONOMY_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'CategoryDTO', schema: taxonomy.CategoryDTO, description: '分类目录条目' },
  { name: 'CategoryListResponse', schema: taxonomy.CategoryListResponse, description: '分类目录响应' },
  { name: 'CreateCategoryRequest', schema: taxonomy.CreateCategoryRequest, description: '创建分类请求' },
  { name: 'PatchCategoryRequest', schema: taxonomy.PatchCategoryRequest, description: '更新分类请求' },
  { name: 'CategoryIdParams', schema: taxonomy.CategoryIdParams, description: '分类 id 路径参数' },
  { name: 'CategoryResponse', schema: taxonomy.CategoryResponse, description: '分类响应' },
  { name: 'TagDTO', schema: taxonomy.TagDTO, description: '标签目录条目' },
  { name: 'TagListResponse', schema: taxonomy.TagListResponse, description: '标签目录响应' },
  { name: 'CreateTagRequest', schema: taxonomy.CreateTagRequest, description: '创建标签请求' },
  { name: 'PatchTagRequest', schema: taxonomy.PatchTagRequest, description: '更新标签请求' },
  { name: 'TagIdParams', schema: taxonomy.TagIdParams, description: '标签 id 路径参数' },
  { name: 'TagResponse', schema: taxonomy.TagResponse, description: '标签响应' },
];

/** 库存域组件。 */
const INVENTORY_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'StockLog', schema: inventory.StockLog, description: '库存流水' },
  { name: 'InventoryResponse', schema: inventory.InventoryResponse, description: '库存读取响应' },
  { name: 'StockMutationResponse', schema: inventory.StockMutationResponse, description: '库存原子操作响应' },
  { name: 'InventoryLogsResponse', schema: inventory.InventoryLogsResponse, description: '库存流水列表响应' },
  { name: 'InventoryLogsQuery', schema: inventory.InventoryLogsQuery, description: '库存流水查询参数' },
  { name: 'StockTakeRequest', schema: inventory.StockTakeRequest, description: '取用请求' },
  { name: 'StockRestockRequest', schema: inventory.StockRestockRequest, description: '补货请求' },
  { name: 'StockAdjustRequest', schema: inventory.StockAdjustRequest, description: '盘点请求' },
  { name: 'PatchInventoryRequest', schema: inventory.PatchInventoryRequest, description: '修改库存阈值请求' },
  { name: 'CreateLotRequest', schema: inventory.CreateLotRequest, description: '创建批次请求' },
  { name: 'PatchLotRequest', schema: inventory.PatchLotRequest, description: '修改批次请求' },
  { name: 'LotListResponse', schema: inventory.LotListResponse, description: '批次列表响应' },
  { name: 'LotParams', schema: inventory.LotParams, description: '批次路径参数' },
  { name: 'FefoQuery', schema: inventory.FefoQuery, description: 'FEFO 建议查询参数' },
  { name: 'FefoSuggestionResponse', schema: inventory.FefoSuggestionResponse, description: 'FEFO 建议响应' },
  { name: 'RepackRequest', schema: inventory.RepackRequest, description: '拆包请求（P1 边界）' },
];

/** 第一批域 schema 的全部组件注册项。 */
export const DOMAIN_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  ...AUTH_SCHEMAS,
  ...FAMILY_SCHEMAS,
  ...ROOM_SCHEMAS,
  ...SPACE_SCHEMAS,
  ...CABINET_SCHEMAS,
  ...CONTAINER_SCHEMAS,
  ...ITEM_SCHEMAS,
  ...TAXONOMY_SCHEMAS,
  ...INVENTORY_SCHEMAS,
];
