/**
 * DataSource：前端唯一的数据访问接口（frontend §5.2）。
 *
 * 约定：
 * - 分组与后端子域一致：auth/family/rooms/cabinets/cells/containers/items/inventory/lots/
 *   catalog/search/ai/media/modelLibrary/notify/jobs/admin/home/exportJobs；
 * - 每个方法返回解析后的 DTO 或抛 `AppError`，不使用 `{ok:false}` 形状；
 * - 读方法带 `ReadOptions`（取消 + ETag），写方法带 `WriteOptions`（If-Match + 幂等键）；
 * - 页面与 feature 只依赖注入的 `DataSource`（`useDataSource()`），禁止直接 fetch；
 *   测试注入内存实现，生产注入 HTTP 实现。
 *
 * 类型来源：DTO 全部来自 `@guiwei/shared` 的 Zod 推导类型；本文件不手写第二套 DTO。
 * 未覆盖端点：P1/P2 边界与低频管理端点（AI 补全、语音、模型修订、目录导入/合并、
 * 管理台审计/存储/导入、借还等）暂不进接口，见 `docs/progress/p4-frontend.md` 的覆盖清单。
 */
import type {
  AddPhotosRequest,
  AdminAuditQuery,
  AdminAuditResponse,
  AdminDisplayNamePatch,
  AdminExportQuery,
  AdminImportUploadRequest,
  AdminImportUploadResponse,
  AdminImportUploadStatusResponse,
  AdminItemsQuery,
  AdminItemsResponse,
  AdminJobsQuery,
  AdminJobsResponse,
  AdminMemberSecurityResponse,
  AdminOpsAction,
  AdminOpsActionRequest,
  AdminOpsStatus,
  AdminPasswordPatch,
  AdminRevokeResponse,
  AdminStatsResponse,
  AdminUserResponse,
  AdminUserStatusRequest,
  AdminUserStatusResponse,
  AdminUsernamePatch,
  AdminUsersQuery,
  AdminUsersResponse,
  AiSearchRequest,
  AiSearchResponse,
  AiUsageResponse,
  BorrowRecordsQuery,
  BorrowRecordsResponse,
  BorrowRequest,
  BorrowResponse,
  BarcodePrepareRequest,
  BarcodePrepareResponse,
  BulkItemsRequest,
  BulkItemsResponse,
  CabinetItemsQuery,
  CabinetItemsResponse,
  CabinetDeleteResponse,
  CabinetListResponse,
  CabinetPatchRequest,
  CabinetResponse,
  CabinetWriteRequest,
  CabinetsQuery,
  CatalogProductListResponse,
  CatalogProductsQuery,
  CatalogProductResponse,
  CategoryListResponse,
  CategoryResponse,
  CellDetailResponse,
  ClearNotificationsResponse,
  CreateCategoryRequest,
  CreateTagRequest,
  PatchCategoryRequest,
  PatchTagRequest,
  TagListResponse,
  TagResponse,
  ReturnRequest,
  ImportApplyResponse,
  ImportRollbackResponse,
  ImportTemplateResponse,
  ChangePasswordRequest,
  CompleteUploadRequest,
  CreateAdminUserRequest,
  CompleteUploadResponse,
  ContainerDeleteQuery,
  ContainerDetailResponse,
  ContainerListResponse,
  ContainerMoveResponse,
  ContainerResponse,
  ContainersQuery,
  CreateContainerRequest,
  CreateContainerResponse,
  CreateFamilyRequest,
  CreateInvitationRequest,
  CreateItemRequest,
  CreateLotRequest,
  CreateUploadRequest,
  CreateUploadResponse,
  DeleteCabinetQuery,
  DeletePasskeyQuery,
  ExportFamilyRequest,
  ExportJobResponse,
  FamilyProductPatchRequest,
  FamilyProductRequest,
  FamilyResponse,
  FefoQuery,
  FefoSuggestionResponse,
  FavoriteRequest,
  FavoriteResponse,
  HistoryQuery,
  HistoryResponse,
  HomeSummaryResponse,
  ImportApplyRequest,
  ImportPreviewRequest,
  ImportPreviewResponse,
  InventoryLogsQuery,
  InventoryLogsResponse,
  InventoryResponse,
  InvitationCreatedResponse,
  InvitationListQuery,
  InvitationListResponse,
  InviteAcceptRequest,
  InvitePreviewResponse,
  ItemListResponse,
  ItemDeleteResponse,
  ItemMoveResponse,
  ItemResponse,
  ItemsQuery,
  Job,
  JobResponse,
  LocationTreeResponse,
  LocationsQuery,
  LotListResponse,
  MemberListResponse,
  MemberResponse,
  MoveContainerRequest,
  MoveItemRequest,
  ModelSuggestionRequest,
  ModelSuggestionResponse,
  NotificationListResponse,
  OwnershipTransferRequest,
  NotificationResponse,
  NotificationsQuery,
  PatchContainerRequest,
  PatchFamilyRequest,
  PatchInventoryRequest,
  PatchItemModelRequest,
  PatchItemRequest,
  PatchLotRequest,
  PatchMemberRequest,
  PatchPreferencesRequest,
  AddPasskeyBeginRequest,
  AddPasskeyBeginResponse,
  AddPasskeyFinishRequest,
  AccountResponse,
  OpsRecoveryConsumeRequest,
  PasskeyBeginRequest,
  PasskeyBeginResponse,
  PasskeyFinishRequest,
  PasskeyResponse,
  RenamePasskeyRequest,
  StepUpBeginResponse,
  StepUpFinishRequest,
  StepUpFinishResponse,
  PairApproveRequest,
  PairApproveResponse,
  PairClaimRequest,
  PairClaimResponse,
  PairDenyRequest,
  PairInspectRequest,
  PairInspectResponse,
  PairPendingResponse,
  PairStartRequest,
  PairStartResponse,
  PasskeyListResponse,
  PasswordLoginRequest,
  PlacementRequest,
  PreferencesResponse,
  ReadAllResponse,
  RecognizeRequest,
  RecognizeResponse,
  RecoveryChangeRequest,
  RecoveryCodesResponse,
  RecoveryPasskeyBeginRequest,
  RecoveryPasskeyBeginResponse,
  RevokeAllSessionsRequest,
  RotateRecoveryCodesRequest,
  RegisterBeginRequest,
  RegisterBeginResponse,
  RegisterFinishRequest,
  ReminderListResponse,
  ReminderPatchRequest,
  ReminderResponse,
  ReorderContainersRequest,
  ReorderRequest,
  ResolveResponse,
  RoomListResponse,
  RoomPatchRequest,
  RoomResponse,
  RoomWriteRequest,
  RoomsQuery,
  SceneQuery,
  SceneResponse,
  SearchQuery,
  SearchResponse,
  SessionListResponse,
  SessionResponse,
  SessionRevokeAllResponse,
  SplitItemRequest,
  SplitItemResponse,
  StockAdjustRequest,
  StockMutationResponse,
  StockRestockRequest,
  StockTakeRequest,
  StorageStatsResponse,
  StructureApplyRequest,
  StructureApplyResponse,
  StructureValidateRequest,
  StructureValidateResponse,
  SuggestQuery,
  SuggestResponse,
  UpdatePhotoRequest,
  UploadStatusResponse,
  PhotosResponse,
  RevisionListResponse,
} from "@guiwei/shared";
import type { ModelLibraryApi } from "./model-library-api";
import type {
  CodesApi,
  LabelPrintsApi,
  LabelRendersApi,
  LabelTemplatesApi,
} from "./label-api";

import type { ReadOptions, ReadResult, WriteOptions, WriteResult } from "../http/types";
import type { ImportContentWriter } from "../http/import-upload";
import type { UploadContentWriter } from "../upload/upload-client";

/** 认证与会话（公开端点 + 会话/邀请接受）。 */
export interface AuthApi {
  getSession(options?: ReadOptions): Promise<ReadResult<SessionResponse>>;
  logout(options?: WriteOptions): Promise<WriteResult<void>>;
  loginWithPassword(input: PasswordLoginRequest, options?: WriteOptions): Promise<WriteResult<SessionResponse>>;
  beginPasskeyLogin(input: PasskeyBeginRequest, options?: WriteOptions): Promise<WriteResult<PasskeyBeginResponse>>;
  finishPasskeyLogin(input: PasskeyFinishRequest, options?: WriteOptions): Promise<WriteResult<SessionResponse>>;
  beginRegistration(input: RegisterBeginRequest, options?: WriteOptions): Promise<WriteResult<RegisterBeginResponse>>;
  finishRegistration(input: RegisterFinishRequest, options?: WriteOptions): Promise<WriteResult<SessionResponse>>;
  changeWithRecoveryCode(input: RecoveryChangeRequest, options?: WriteOptions): Promise<WriteResult<SessionResponse>>;
  /** 恢复码换新 Passkey 的注册 begin（只校验恢复码，不消费）。 */
  beginRecoveryPasskey(
    input: RecoveryPasskeyBeginRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<RecoveryPasskeyBeginResponse>>;
  previewInvitation(token: string, options?: ReadOptions): Promise<ReadResult<InvitePreviewResponse>>;
  acceptInvitation(token: string, input: InviteAcceptRequest, options?: WriteOptions): Promise<WriteResult<SessionResponse>>;
  listSessions(options?: ReadOptions): Promise<ReadResult<SessionListResponse>>;
  revokeSession(sessionId: string, options?: WriteOptions): Promise<WriteResult<void>>;
  /** 修改密码（当前密码或恢复码二选一）；成功 204 且服务端轮换当前 Cookie、吊销其它会话。 */
  changePassword(input: ChangePasswordRequest, options?: WriteOptions): Promise<WriteResult<void>>;
  /** 账号摘要：用户名、密码状态、Passkey/会话列表、恢复与 step-up 状态。 */
  getAccount(options?: ReadOptions): Promise<ReadResult<AccountResponse>>;
  /** 开始 Passkey step-up（用于添加 Passkey/设置密码等敏感操作）。 */
  beginStepUp(options?: WriteOptions): Promise<WriteResult<StepUpBeginResponse>>;
  /** 完成 Passkey step-up。 */
  finishStepUp(input: StepUpFinishRequest, options?: WriteOptions): Promise<WriteResult<StepUpFinishResponse>>;
  /** 开始添加 Passkey（新鲜 step-up 或当前密码重验）。 */
  beginAddPasskey(
    input: AddPasskeyBeginRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<AddPasskeyBeginResponse>>;
  /** 完成添加 Passkey。 */
  finishAddPasskey(
    input: AddPasskeyFinishRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<PasskeyResponse>>;
  /** 重命名 Passkey 标签。 */
  renamePasskey(
    passkeyId: string,
    input: RenamePasskeyRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<PasskeyResponse>>;
  /** 兑换运维一次性恢复令牌（break-glass）；成功后签发新会话。 */
  consumeOpsRecovery(
    input: OpsRecoveryConsumeRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<SessionResponse>>;
  /** Passkey 凭证列表；不返回公钥。 */
  listPasskeys(options?: ReadOptions): Promise<ReadResult<PasskeyListResponse>>;
  /** 撤销 Passkey；删除最后一个认证因子时需 `recoveryCode`（缺失 422、错误 401）。 */
  deletePasskey(
    passkeyId: string,
    query?: DeletePasskeyQuery,
    options?: WriteOptions,
  ): Promise<WriteResult<void>>;
  /** 登出全部设备；保留当前会话并返回实际吊销数。 */
  revokeAllSessions(
    input: RevokeAllSessionsRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<SessionRevokeAllResponse>>;
  /** 恢复码轮换（密码或当前恢复码验证）；新 10 组明文仅本次返回。 */
  rotateRecoveryCodes(
    input: RotateRecoveryCodesRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<RecoveryCodesResponse>>;
  /** 开始手机扫码登录：PC 无凭据，返回二维码与一次性轮询凭证。 */
  startPairLogin(input: PairStartRequest, options?: WriteOptions): Promise<WriteResult<PairStartResponse>>;
  /**
   * PC 轮询配对状态。
   *
   * 202 返回 pending；200 表示已批准并在响应当中设置会话 Cookie（返回 SessionResponse）。
   */
  pollPairLogin(
    pairId: string,
    pollToken: string,
    options?: ReadOptions,
  ): Promise<ReadResult<PairPendingResponse | SessionResponse>>;
  /** 手机校验二维码并取得 UV step-up 选项。 */
  inspectPairLogin(input: PairInspectRequest, options?: WriteOptions): Promise<WriteResult<PairInspectResponse>>;
  /**
   * 手机用户码领取（相机被拒/无法扫码的兜底路径）。
   *
   * 用户码只在 pending 票据内唯一且 5 分钟过期；成功返回与 inspect 同构的 PC 上下文
   * 与一次性 step-up 挑战。失败由服务端限流（RATE_LIMITED）与票据状态码表达。
   */
  claimPairLogin(input: PairClaimRequest, options?: WriteOptions): Promise<WriteResult<PairClaimResponse>>;
  /** 手机批准（UV 断言）。 */
  approvePairLogin(input: PairApproveRequest, options?: WriteOptions): Promise<WriteResult<PairApproveResponse>>;
  /** 手机拒绝。 */
  denyPairLogin(input: PairDenyRequest, options?: WriteOptions): Promise<WriteResult<void>>;
}

/** 家庭、成员、邀请、偏好与所有权。 */
export interface FamilyApi {
  get(options?: ReadOptions): Promise<ReadResult<FamilyResponse>>;
  create(input: CreateFamilyRequest, options?: WriteOptions): Promise<WriteResult<FamilyResponse>>;
  patch(input: PatchFamilyRequest, options?: WriteOptions): Promise<WriteResult<FamilyResponse>>;
  listMembers(options?: ReadOptions): Promise<ReadResult<MemberListResponse>>;
  patchMember(memberId: string, input: PatchMemberRequest, options?: WriteOptions): Promise<WriteResult<MemberResponse>>;
  removeMember(memberId: string, options?: WriteOptions): Promise<WriteResult<void>>;
  /** 转移所有权（owner；幂等键必填）；成功后当前用户降为 admin。 */
  transferOwnership(input: OwnershipTransferRequest, options?: WriteOptions): Promise<WriteResult<void>>;
  /** 退出家庭（非 owner）；成功 204 且服务端清空 activeFamily、清除当前会话 Cookie。 */
  leaveFamily(options?: WriteOptions): Promise<WriteResult<void>>;
  getPreferences(options?: ReadOptions): Promise<ReadResult<PreferencesResponse>>;
  patchPreferences(input: PatchPreferencesRequest, options?: WriteOptions): Promise<WriteResult<PreferencesResponse>>;
  /**
   * 邀请列表（管理可见）。
   *
   * @param query 筛选与上限：默认 `status=pending` 只返回待处理；`all` 含保留期内的终态历史。
   * @param options 取消信号与条件缓存选项。
   */
  listInvitations(
    query?: InvitationListQuery,
    options?: ReadOptions,
  ): Promise<ReadResult<InvitationListResponse>>;
  createInvitation(input: CreateInvitationRequest, options?: WriteOptions): Promise<WriteResult<InvitationCreatedResponse>>;
  revokeInvitation(invitationId: string, options?: WriteOptions): Promise<WriteResult<void>>;
}

/** 家庭数据导出任务（异步任务：进度经 jobs/SSE，产物经 exportJobs 查询）。 */
export interface ExportApi {
  createFamilyExport(input: ExportFamilyRequest, options?: WriteOptions): Promise<WriteResult<ExportJobResponse>>;
  getFamilyExport(exportJobId: string, options?: ReadOptions): Promise<ReadResult<ExportJobResponse>>;
}

/** 房间。 */
export interface RoomsApi {
  list(query?: RoomsQuery, options?: ReadOptions): Promise<ReadResult<RoomListResponse>>;
  create(input: RoomWriteRequest, options?: WriteOptions): Promise<WriteResult<RoomResponse>>;
  reorder(input: ReorderRequest, options?: WriteOptions): Promise<WriteResult<RoomListResponse>>;
  patch(roomId: string, input: RoomPatchRequest, options?: WriteOptions): Promise<WriteResult<RoomResponse>>;
  remove(roomId: string, options?: WriteOptions): Promise<WriteResult<void>>;
}

/** 柜体定义、结构、场景与柜内检索。 */
export interface CabinetsApi {
  list(query?: CabinetsQuery, options?: ReadOptions): Promise<ReadResult<CabinetListResponse>>;
  create(input: CabinetWriteRequest, options?: WriteOptions): Promise<WriteResult<CabinetResponse>>;
  get(cabinetId: string, options?: ReadOptions): Promise<ReadResult<CabinetResponse>>;
  patch(cabinetId: string, input: CabinetPatchRequest, options?: WriteOptions): Promise<WriteResult<CabinetResponse>>;
  remove(cabinetId: string, query?: DeleteCabinetQuery, options?: WriteOptions): Promise<WriteResult<CabinetDeleteResponse>>;
  copy(cabinetId: string, options?: WriteOptions): Promise<WriteResult<CabinetResponse>>;
  restore(cabinetId: string, options?: WriteOptions): Promise<WriteResult<CabinetResponse>>;
  listItems(cabinetId: string, query?: CabinetItemsQuery, options?: ReadOptions): Promise<ReadResult<CabinetItemsResponse>>;
  listRevisions(cabinetId: string, options?: ReadOptions): Promise<ReadResult<RevisionListResponse>>;
  getScene(cabinetId: string, query?: SceneQuery, options?: ReadOptions): Promise<ReadResult<SceneResponse>>;
  validateStructure(cabinetId: string, input: StructureValidateRequest, options?: WriteOptions): Promise<WriteResult<StructureValidateResponse>>;
  applyStructure(cabinetId: string, input: StructureApplyRequest, options?: WriteOptions): Promise<WriteResult<StructureApplyResponse>>;
  getLocationTree(query?: LocationsQuery, options?: ReadOptions): Promise<ReadResult<LocationTreeResponse>>;
}

/** 格位与格位内收纳盒。 */
export interface CellsApi {
  get(cellKey: string, options?: ReadOptions): Promise<ReadResult<CellDetailResponse>>;
  listContainers(cellKey: string, options?: ReadOptions): Promise<ReadResult<ContainerListResponse>>;
  createContainer(cellKey: string, input: CreateContainerRequest, options?: WriteOptions): Promise<WriteResult<CreateContainerResponse>>;
  reorderContainers(cellKey: string, input: ReorderContainersRequest, options?: WriteOptions): Promise<WriteResult<ContainerListResponse>>;
}

/** 收纳盒。 */
export interface ContainersApi {
  list(query?: ContainersQuery, options?: ReadOptions): Promise<ReadResult<ContainerListResponse>>;
  get(containerId: string, options?: ReadOptions): Promise<ReadResult<ContainerDetailResponse>>;
  patch(containerId: string, input: PatchContainerRequest, options?: WriteOptions): Promise<WriteResult<ContainerResponse>>;
  remove(containerId: string, query?: ContainerDeleteQuery, options?: WriteOptions): Promise<WriteResult<void>>;
  restore(containerId: string, options?: WriteOptions): Promise<WriteResult<ContainerResponse>>;
  purge(containerId: string, options?: WriteOptions): Promise<WriteResult<void>>;
  move(containerId: string, input: MoveContainerRequest, options?: WriteOptions): Promise<WriteResult<ContainerMoveResponse>>;
  patchPlacement(containerId: string, input: PlacementRequest, options?: WriteOptions): Promise<WriteResult<ContainerResponse>>;
}

/** 物品、照片与历史。 */
export interface ItemsApi {
  list(query?: ItemsQuery, options?: ReadOptions): Promise<ReadResult<ItemListResponse>>;
  create(input: CreateItemRequest, options?: WriteOptions): Promise<WriteResult<ItemResponse>>;
  get(itemId: string, options?: ReadOptions): Promise<ReadResult<ItemResponse>>;
  patch(itemId: string, input: PatchItemRequest, options?: WriteOptions): Promise<WriteResult<ItemResponse>>;
  remove(itemId: string, options?: WriteOptions): Promise<WriteResult<ItemDeleteResponse>>;
  favorite(itemId: string, input: FavoriteRequest, options?: WriteOptions): Promise<WriteResult<FavoriteResponse>>;
  history(itemId: string, query?: HistoryQuery, options?: ReadOptions): Promise<ReadResult<HistoryResponse>>;
  move(itemId: string, input: MoveItemRequest, options?: WriteOptions): Promise<WriteResult<ItemMoveResponse>>;
  addPhotos(itemId: string, input: AddPhotosRequest, options?: WriteOptions): Promise<WriteResult<PhotosResponse>>;
  updatePhoto(itemId: string, photoId: string, input: UpdatePhotoRequest, options?: WriteOptions): Promise<WriteResult<PhotosResponse>>;
  deletePhoto(itemId: string, photoId: string, options?: WriteOptions): Promise<WriteResult<PhotosResponse>>;
  split(itemId: string, input: SplitItemRequest, options?: WriteOptions): Promise<WriteResult<SplitItemResponse>>;
  restore(itemId: string, options?: WriteOptions): Promise<WriteResult<ItemResponse>>;
  purge(itemId: string, options?: WriteOptions): Promise<WriteResult<void>>;
  patchModel(itemId: string, input: PatchItemModelRequest, options?: WriteOptions): Promise<WriteResult<ItemResponse>>;
  /** 登记借出（状态置 `lent`；借出人/数量/约定归还；每物品最多一条未归还记录）。 */
  borrow(itemId: string, input: BorrowRequest, options?: WriteOptions): Promise<WriteResult<BorrowResponse>>;
  /** 归还（状态回 `stored`；无未归还记录返回 409）。 */
  return(itemId: string, input: ReturnRequest, options?: WriteOptions): Promise<WriteResult<BorrowResponse>>;
}

/** 分类与标签目录（系统分类只读；家庭分类/标签可维护）。 */
export interface TaxonomyApi {
  /** 系统 + 家庭分类（深度优先，含 itemCount/isSystem）。 */
  listCategories(options?: ReadOptions): Promise<ReadResult<CategoryListResponse>>;
  createCategory(input: CreateCategoryRequest, options?: WriteOptions): Promise<WriteResult<CategoryResponse>>;
  patchCategory(categoryId: string, input: PatchCategoryRequest, options?: WriteOptions): Promise<WriteResult<CategoryResponse>>;
  /** 删除家庭分类：子分类上移父级，物品分类置空（系统分类 403）。 */
  removeCategory(categoryId: string, options?: WriteOptions): Promise<WriteResult<void>>;
  /** 家庭标签（含引用计数）。 */
  listTags(options?: ReadOptions): Promise<ReadResult<TagListResponse>>;
  createTag(input: CreateTagRequest, options?: WriteOptions): Promise<WriteResult<TagResponse>>;
  patchTag(tagId: string, input: PatchTagRequest, options?: WriteOptions): Promise<WriteResult<TagResponse>>;
  /** 删除标签：级联清理物品标签关联。 */
  removeTag(tagId: string, options?: WriteOptions): Promise<WriteResult<void>>;
}

/** 借还记录（家庭范围；`overdue` 由服务端按当前时间派生）。 */
export interface BorrowsApi {
  list(query?: BorrowRecordsQuery, options?: ReadOptions): Promise<ReadResult<BorrowRecordsResponse>>;
}

/** 库存与流水。 */
export interface InventoryApi {
  get(itemId: string, options?: ReadOptions): Promise<ReadResult<InventoryResponse>>;
  patch(itemId: string, input: PatchInventoryRequest, options?: WriteOptions): Promise<WriteResult<InventoryResponse>>;
  take(itemId: string, input: StockTakeRequest, options?: WriteOptions): Promise<WriteResult<StockMutationResponse>>;
  restock(itemId: string, input: StockRestockRequest, options?: WriteOptions): Promise<WriteResult<StockMutationResponse>>;
  adjust(itemId: string, input: StockAdjustRequest, options?: WriteOptions): Promise<WriteResult<StockMutationResponse>>;
  listLogs(itemId: string, query?: InventoryLogsQuery, options?: ReadOptions): Promise<ReadResult<InventoryLogsResponse>>;
}

/** 批次与 FEFO 建议。 */
export interface LotsApi {
  list(itemId: string, options?: ReadOptions): Promise<ReadResult<LotListResponse>>;
  create(itemId: string, input: CreateLotRequest, options?: WriteOptions): Promise<WriteResult<LotListResponse>>;
  patch(itemId: string, lotId: string, input: PatchLotRequest, options?: WriteOptions): Promise<WriteResult<LotListResponse>>;
  remove(itemId: string, lotId: string, options?: WriteOptions): Promise<WriteResult<LotListResponse>>;
  fefoSuggestion(itemId: string, query?: FefoQuery, options?: ReadOptions): Promise<ReadResult<FefoSuggestionResponse>>;
}

/** 商品目录、条码解析、条码商品图准备、家庭商品与第三方缓存删除。 */
export interface CatalogApi {
  resolve(barcode: string, options?: ReadOptions): Promise<ReadResult<ResolveResponse>>;
  /**
   * 条码商品图准备：只读永久缓存并下载商品图（不触发第三方外呼）。
   *
   * @param input 规范化条码（8–14 位数字）。
   * @param options 取消信号；该端点不需要 If-Match 或幂等键。
   * @returns 商品图 fileId/尺寸与可读 warning；无图、过期或下载失败时 fileId 为 null。
   * @throws AppError 403/422/429/5xx；无图不是错误，由页面按 warning 降级。
   */
  prepare(
    input: BarcodePrepareRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<BarcodePrepareResponse>>;
  listProducts(query?: CatalogProductsQuery, options?: ReadOptions): Promise<ReadResult<CatalogProductListResponse>>;
  createFamilyProduct(input: FamilyProductRequest, options?: WriteOptions): Promise<WriteResult<CatalogProductResponse>>;
  patchFamilyProduct(productId: string, input: FamilyProductPatchRequest, options?: WriteOptions): Promise<WriteResult<CatalogProductResponse>>;
  deprecateFamilyProduct(productId: string, options?: WriteOptions): Promise<WriteResult<void>>;
  /**
   * 硬删除第三方缓存商品（仅 `scope='third_party_cache'`）。
   *
   * @param productId 第三方缓存商品 id。
   * @param options 必须携带 `ifMatch`（商品的 `version`）；缺失时服务端返回 428。
   * @returns 删除成功返回 204 空响应。
   * @throws AppError 404（不存在、已删除或非第三方缓存）、409（版本冲突）、428（缺少 If-Match）。
   *
   * @remarks 删除只清理缓存条目与条码映射，不改动已创建物品或家庭商品；下一次解析会重新请求
   * 第三方来源，因此调用方成功后必须失效目录查询。
   */
  deleteThirdPartyProduct(
    productId: string,
    options: WriteOptions & { ifMatch: number | string },
  ): Promise<WriteResult<void>>;
  exportProducts(options?: ReadOptions): Promise<ReadResult<ExportJobResponse>>;
}

/** 检索。 */
export interface SearchApi {
  search(query: SearchQuery, options?: ReadOptions): Promise<ReadResult<SearchResponse>>;
  suggest(query: SuggestQuery, options?: ReadOptions): Promise<ReadResult<SuggestResponse>>;
}

/** AI 能力（找物解析、拍照识别、模型建议、用量）。 */
export interface AiApi {
  search(input: AiSearchRequest, options?: WriteOptions): Promise<WriteResult<AiSearchResponse>>;
  recognize(input: RecognizeRequest, options?: WriteOptions): Promise<WriteResult<RecognizeResponse>>;
  /**
   * AI 新建物品的模型建议（请求内模型索引 + `item.model.find`）。
   *
   * @param input 合并后的草稿名称/分类/标签；名称必填。
   * @param options 取消信号；不要求幂等键（服务端把用量记入 `add_item`）。
   * @returns 建议或合法空建议；空建议的 `reason` 为稳定原因码。
   * @throws AppError 403/429/503；失败由调用方放弃预选，不阻塞保存。
   */
  suggestModel(
    input: ModelSuggestionRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<ModelSuggestionResponse>>;
  usage(options?: ReadOptions): Promise<ReadResult<AiUsageResponse>>;
}

/** 媒体与上传会话（内容上传按流式协议单独处理，不经过 JSON 写）。 */
export interface MediaApi {
  createUpload(input: CreateUploadRequest, options?: WriteOptions): Promise<WriteResult<CreateUploadResponse>>;
  getUploadStatus(uploadId: string, options?: ReadOptions): Promise<ReadResult<UploadStatusResponse>>;
  completeUpload(uploadId: string, input: CompleteUploadRequest, options?: WriteOptions): Promise<WriteResult<CompleteUploadResponse>>;
  abortUpload(uploadId: string, options?: WriteOptions): Promise<WriteResult<void>>;
  /**
   * DEV 预览专用：内容写入器覆盖。
   *
   * 真实 HTTP 实现没有该字段，页面据此回退到 XHR；预览数据源用它把字节写入替换为
   * 内存进度（含 `?uploadFail=1` 失败模拟），避免向不存在的预览地址发 PUT。
   */
  readonly devContentWriter?: UploadContentWriter;
}

export interface NotifyApi {
  list(query?: NotificationsQuery, options?: ReadOptions): Promise<ReadResult<NotificationListResponse>>;
  markRead(notificationId: string, options?: WriteOptions): Promise<WriteResult<NotificationResponse>>;
  dismiss(notificationId: string, options?: WriteOptions): Promise<WriteResult<NotificationResponse>>;
  markAllRead(options?: WriteOptions): Promise<WriteResult<ReadAllResponse>>;
  /** 全部清空（删除当前家庭中本人可见的通知；幂等，重复返回 `deleted=0`）。 */
  clearAll(options?: WriteOptions): Promise<WriteResult<ClearNotificationsResponse>>;
  listReminders(options?: ReadOptions): Promise<ReadResult<ReminderListResponse>>;
  patchReminder(reminderId: string, input: ReminderPatchRequest, options?: WriteOptions): Promise<WriteResult<ReminderResponse>>;
}

/** 任务读取与取消（进度经 `data/sse` 的 JobEventsClient 消费）。 */
export interface JobsApi {
  get(jobId: string, options?: ReadOptions): Promise<ReadResult<JobResponse>>;
  cancel(jobId: string, options?: WriteOptions): Promise<WriteResult<JobResponse>>;
}

/** 首页聚合。 */
export interface HomeApi {
  summary(options?: ReadOptions): Promise<ReadResult<HomeSummaryResponse>>;
}

/** 管理台（总览、用户管理、物品表格、批量、任务、审计、存储、导出、CSV 导入）。 */
export interface AdminApi {
  /** 家庭用户目录（owner-only；账号/角色/状态/最近登录，不含密码与凭据）。 */
  listUsers(query?: AdminUsersQuery, options?: ReadOptions): Promise<ReadResult<AdminUsersResponse>>;
  /** 添加用户（创建账号并加入家庭；幂等；直接设置密码）。 */
  createUser(input: CreateAdminUserRequest, options?: WriteOptions): Promise<WriteResult<AdminUserResponse>>;
  /** 改用户名（保存即生效；不影响现有会话；唯一性 409）。 */
  patchUsername(userId: string, input: AdminUsernamePatch, options?: WriteOptions): Promise<WriteResult<AdminUserResponse>>;
  /** 管理员直接改密码（吊销该用户其它会话）；成功 204。 */
  patchPassword(userId: string, input: AdminPasswordPatch, options?: WriteOptions): Promise<WriteResult<void>>;
  /** 改成员显示名（账号级；通知本人；同值幂等）。 */
  patchDisplayName(userId: string, input: AdminDisplayNamePatch, options?: WriteOptions): Promise<WriteResult<AdminUserResponse>>;
  /** 停用成员账号（状态迁移 + 吊销全部会话 + 通知本人）。 */
  suspendUser(userId: string, input: AdminUserStatusRequest, options?: WriteOptions): Promise<WriteResult<AdminUserStatusResponse>>;
  /** 恢复成员账号（不恢复旧会话，需重新登录）。 */
  resumeUser(userId: string, input: AdminUserStatusRequest, options?: WriteOptions): Promise<WriteResult<AdminUserStatusResponse>>;
  /** 成员安全总览（会话/Passkey/恢复码治理事实；不含凭据明文）。 */
  memberSecurity(userId: string, options?: ReadOptions): Promise<ReadResult<AdminMemberSecurityResponse>>;
  /** 定向吊销成员单个会话（幂等）。 */
  revokeMemberSession(userId: string, sessionId: string, options?: WriteOptions): Promise<WriteResult<AdminRevokeResponse>>;
  /** 吊销成员全部会话（幂等）。 */
  revokeMemberSessions(userId: string, options?: WriteOptions): Promise<WriteResult<AdminRevokeResponse>>;
  /** 吊销成员一个 Passkey（幂等）。 */
  revokeMemberPasskey(userId: string, passkeyId: string, options?: WriteOptions): Promise<WriteResult<AdminRevokeResponse>>;
  /** 吊销成员恢复码（幂等）。 */
  revokeMemberRecoveryCodes(userId: string, options?: WriteOptions): Promise<WriteResult<AdminRevokeResponse>>;
  stats(options?: ReadOptions): Promise<ReadResult<AdminStatsResponse>>;
  items(query?: AdminItemsQuery, options?: ReadOptions): Promise<ReadResult<AdminItemsResponse>>;
  bulk(input: BulkItemsRequest, options?: WriteOptions): Promise<WriteResult<BulkItemsResponse>>;
  jobs(query?: AdminJobsQuery, options?: ReadOptions): Promise<ReadResult<AdminJobsResponse>>;
  /** 重试死信任务（仅 dead → queued；幂等键防重复入队）。 */
  retryJob(jobId: string, options?: WriteOptions): Promise<WriteResult<Job>>;
  /** 取消任务（queued 立即/running 等待检查点；幂等键防重复提交）。 */
  cancelJob(jobId: string, options?: WriteOptions): Promise<WriteResult<Job>>;
  /** 管理台物品导出（异步任务；进度用 `taskJobId` 走 `jobs.get`）。 */
  exportItems(input: AdminExportQuery, options?: WriteOptions): Promise<WriteResult<ExportJobResponse>>;
  /** 审计视图（只读、游标分页）。 */
  audit(query?: AdminAuditQuery, options?: ReadOptions): Promise<ReadResult<AdminAuditResponse>>;
  /** 存储用量（媒体/文件/导出/配额/磁盘水位）。 */
  storage(options?: ReadOptions): Promise<ReadResult<StorageStatsResponse>>;
  /** 运维中心聚合状态（owner/admin 只读；状态文件缺失时为空态 + warnings）。 */
  opsStatus(options?: ReadOptions): Promise<ReadResult<AdminOpsStatus>>;
  /** 触发一次受限运维操作（仅 owner；同 action 排队/运行中返回 409）。 */
  opsAction(input: AdminOpsActionRequest, options?: WriteOptions): Promise<WriteResult<AdminOpsAction>>;
  /** 查询单次运维操作状态（owner/admin；用于 pending → 终态轮询）。 */
  opsActionRequest(requestId: string, options?: ReadOptions): Promise<ReadResult<AdminOpsAction>>;
  /** CSV 导入模板（列定义/样例/上限）。 */
  importTemplate(options?: ReadOptions): Promise<ReadResult<ImportTemplateResponse>>;
  /** CSV 导入预览（dry-run；读取已上传文件，返回映射/错误/警告/哈希）。 */
  previewImport(input: ImportPreviewRequest, options?: WriteOptions): Promise<WriteResult<ImportPreviewResponse>>;
  /** CSV 导入应用（幂等；逐行结果 + 批次 id）。 */
  applyImport(input: ImportApplyRequest, options?: WriteOptions): Promise<WriteResult<ImportApplyResponse>>;
  /** 按导入批次回滚（只软删导入后未修改的物品；重复调用幂等）。 */
  rollbackImport(batchId: string, options?: WriteOptions): Promise<WriteResult<ImportRollbackResponse>>;
  /** 创建导入上传会话（二段式上传第一步：声明文件名/大小/可选哈希）。 */
  createImportUpload(input: AdminImportUploadRequest, options?: WriteOptions): Promise<WriteResult<AdminImportUploadResponse>>;
  /** 导入上传会话状态（声明/已接收字节/内容哈希/登记文件 id）。 */
  importUploadStatus(uploadId: string, options?: ReadOptions): Promise<ReadResult<AdminImportUploadStatusResponse>>;
  /** 取消导入上传会话。 */
  abortImportUpload(uploadId: string, options?: WriteOptions): Promise<WriteResult<void>>;
  /**
   * 导入内容写入器（原始 `text/csv` 字节流，浏览器 XHR 报告进度/支持取消）。
   *
   * 真实 HTTP 实现由 `createImportContentWriter` 提供；DEV 预览/测试可替换为内存实现。
   */
  readonly importContentWriter: ImportContentWriter;
}

/** 数据访问总接口：唯一注入点。 */
export interface DataSource {
  auth: AuthApi;
  family: FamilyApi;
  exportJobs: ExportApi;
  rooms: RoomsApi;
  cabinets: CabinetsApi;
  cells: CellsApi;
  containers: ContainersApi;
  items: ItemsApi;
  inventory: InventoryApi;
  lots: LotsApi;
  taxonomy: TaxonomyApi;
  borrows: BorrowsApi;
  catalog: CatalogApi;
  search: SearchApi;
  ai: AiApi;
  media: MediaApi;
  modelLibrary: ModelLibraryApi;
  notify: NotifyApi;
  jobs: JobsApi;
  home: HomeApi;
  admin: AdminApi;
  /** 标签码：实体口径列表/汇总、码详情、扫码解析与生命周期写（0.8.6）。 */
  codes: CodesApi;
  /** 标签模板：列表/CRUD/默认/预览（唯一预览入口）。 */
  labelTemplates: LabelTemplatesApi;
  /** 标签渲染：单件 PNG/PDF 与批量多页 PDF（纯读，二进制）。 */
  labelRenders: LabelRendersApi;
  /** 打印动作记录（只追加；唯一写入口）。 */
  labelPrints: LabelPrintsApi;
}

export type { ModelLibraryApi } from "./model-library-api";
export type { CodesApi, LabelPrintsApi, LabelRenderDownload, LabelRendersApi, LabelTemplatesApi } from "./label-api";
export type { LabelEntityType, LabelTemplateKind } from "@guiwei/shared";
