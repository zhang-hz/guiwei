/**
 * 认证、家庭、邀请、偏好与家庭导出的 HTTP 实现。
 *
 * 端点、请求/响应类型全部来自共享契约（data-and-api §7.1/§7.2）；本文件只做
 * 路径拼接、查询参数与读写头透传，不包含业务规则与权限判断。
 */
import type {
  AddPasskeyBeginRequest,
  AddPasskeyBeginResponse,
  AddPasskeyFinishRequest,
  AccountResponse,
  ChangePasswordRequest,
  CreateFamilyRequest,
  CreateInvitationRequest,
  DeletePasskeyQuery,
  ExportFamilyRequest,
  ExportJobResponse,
  FamilyResponse,
  InvitationCreatedResponse,
  InvitationListQuery,
  InvitationListResponse,
  InviteAcceptRequest,
  InvitePreviewResponse,
  MemberListResponse,
  MemberResponse,
  OwnershipTransferRequest,
  PasskeyBeginRequest,
  PasskeyBeginResponse,
  PasskeyFinishRequest,
  PairApproveRequest,
  PairApproveResponse,
  PairClaimRequest,
  PairClaimResponse,
  PairDenyRequest,
  PairInspectRequest,
  PairInspectResponse,
  PairPendingResponse,
  OpsRecoveryConsumeRequest,
  PairStartRequest,
  PairStartResponse,
  PasskeyListResponse,
  PasskeyResponse,
  RenamePasskeyRequest,
  StepUpBeginResponse,
  StepUpFinishRequest,
  StepUpFinishResponse,
  PasswordLoginRequest,
  PatchFamilyRequest,
  PatchMemberRequest,
  PatchPreferencesRequest,
  PreferencesResponse,
  RecoveryChangeRequest,
  RecoveryCodesResponse,
  RecoveryPasskeyBeginRequest,
  RecoveryPasskeyBeginResponse,
  RegisterBeginRequest,
  RegisterBeginResponse,
  RegisterFinishRequest,
  RevokeAllSessionsRequest,
  RotateRecoveryCodesRequest,
  SessionListResponse,
  SessionResponse,
  SessionRevokeAllResponse,
} from "@guiwei/shared";

import type { ReadOptions, WriteOptions } from "../../http/types";
import type { AuthApi, ExportApi, FamilyApi } from "../types";
import { HttpGroup, segment, toQuery } from "./base";

export class AuthApiHttp extends HttpGroup implements AuthApi {
  getSession(options?: ReadOptions) {
    return this.read<SessionResponse>("/auth/session", undefined, options);
  }

  logout(options?: WriteOptions) {
    return this.write<void>("POST", "/auth/logout", undefined, options);
  }

  loginWithPassword(input: PasswordLoginRequest, options?: WriteOptions) {
    return this.write<SessionResponse>("POST", "/auth/login/password", input, options);
  }

  beginPasskeyLogin(input: PasskeyBeginRequest, options?: WriteOptions) {
    return this.write<PasskeyBeginResponse>("POST", "/auth/passkey/begin", input, options);
  }

  finishPasskeyLogin(input: PasskeyFinishRequest, options?: WriteOptions) {
    return this.write<SessionResponse>("POST", "/auth/passkey/finish", input, options);
  }

  beginRegistration(input: RegisterBeginRequest, options?: WriteOptions) {
    return this.write<RegisterBeginResponse>("POST", "/auth/register/begin", input, options);
  }

  finishRegistration(input: RegisterFinishRequest, options?: WriteOptions) {
    return this.write<SessionResponse>("POST", "/auth/register/finish", input, options);
  }

  changeWithRecoveryCode(input: RecoveryChangeRequest, options?: WriteOptions) {
    return this.writeIdempotent<SessionResponse>("POST", "/auth/recovery/change", input, options);
  }

  beginRecoveryPasskey(input: RecoveryPasskeyBeginRequest, options?: WriteOptions) {
    return this.write<RecoveryPasskeyBeginResponse>(
      "POST",
      "/auth/recovery/passkey/begin",
      input,
      options,
    );
  }

  previewInvitation(token: string, options?: ReadOptions) {
    return this.read<InvitePreviewResponse>(`/auth/invite/${segment(token)}`, undefined, options);
  }

  acceptInvitation(token: string, input: InviteAcceptRequest, options?: WriteOptions) {
    return this.writeIdempotent<SessionResponse>(
      "POST",
      `/auth/invite/${segment(token)}/accept`,
      input,
      options,
    );
  }

  listSessions(options?: ReadOptions) {
    return this.read<SessionListResponse>("/auth/sessions", undefined, options);
  }

  revokeSession(sessionId: string, options?: WriteOptions) {
    return this.write<void>("DELETE", `/auth/sessions/${segment(sessionId)}`, undefined, options);
  }

  changePassword(input: ChangePasswordRequest, options?: WriteOptions) {
    return this.write<void>("POST", "/auth/password/change", input, options);
  }

  getAccount(options?: ReadOptions) {
    return this.read<AccountResponse>("/auth/account", undefined, options);
  }

  beginStepUp(options?: WriteOptions) {
    return this.write<StepUpBeginResponse>("POST", "/auth/step-up/begin", {}, options);
  }

  finishStepUp(input: StepUpFinishRequest, options?: WriteOptions) {
    return this.write<StepUpFinishResponse>("POST", "/auth/step-up/finish", input, options);
  }

  beginAddPasskey(input: AddPasskeyBeginRequest, options?: WriteOptions) {
    return this.write<AddPasskeyBeginResponse>(
      "POST",
      "/auth/passkeys/begin",
      input,
      options,
    );
  }

  finishAddPasskey(input: AddPasskeyFinishRequest, options?: WriteOptions) {
    return this.write<PasskeyResponse>("POST", "/auth/passkeys/finish", input, options);
  }

  renamePasskey(passkeyId: string, input: RenamePasskeyRequest, options?: WriteOptions) {
    return this.write<PasskeyResponse>(
      "PATCH",
      `/auth/passkeys/${segment(passkeyId)}`,
      input,
      options,
    );
  }

  consumeOpsRecovery(input: OpsRecoveryConsumeRequest, options?: WriteOptions) {
    return this.writeIdempotent<SessionResponse>("POST", "/auth/recovery/ops/consume", input, options);
  }

  listPasskeys(options?: ReadOptions) {
    return this.read<PasskeyListResponse>("/auth/passkeys", undefined, options);
  }

  deletePasskey(passkeyId: string, query?: DeletePasskeyQuery, options?: WriteOptions) {
    // 恢复码走查询串（契约 `DELETE /auth/passkeys/:id?recoveryCode=`），不放进请求体。
    return this.write<void>("DELETE", `/auth/passkeys/${segment(passkeyId)}`, undefined, {
      ...options,
      query: toQuery(query),
    });
  }

  revokeAllSessions(input: RevokeAllSessionsRequest, options?: WriteOptions) {
    return this.write<SessionRevokeAllResponse>(
      "POST",
      "/auth/sessions/revoke-all",
      input,
      options,
    );
  }

  rotateRecoveryCodes(input: RotateRecoveryCodesRequest, options?: WriteOptions) {
    return this.write<RecoveryCodesResponse>(
      "POST",
      "/auth/recovery-codes/rotate",
      input,
      options,
    );
  }

  startPairLogin(input: PairStartRequest, options?: WriteOptions) {
    return this.write<PairStartResponse>("POST", "/auth/pair/start", input, options);
  }

  pollPairLogin(pairId: string, pollToken: string, options?: ReadOptions) {
    return this.read<PairPendingResponse | SessionResponse>(
      `/auth/pair/status/${segment(pairId)}`,
      undefined,
      { ...options, headers: { ...options?.headers, "X-Pair-Poll-Token": pollToken } },
    );
  }

  inspectPairLogin(input: PairInspectRequest, options?: WriteOptions) {
    return this.write<PairInspectResponse>("POST", "/auth/pair/inspect", input, options);
  }

  claimPairLogin(input: PairClaimRequest, options?: WriteOptions) {
    return this.write<PairClaimResponse>("POST", "/auth/pair/claim", input, options);
  }

  approvePairLogin(input: PairApproveRequest, options?: WriteOptions) {
    return this.write<PairApproveResponse>("POST", "/auth/pair/approve", input, options);
  }

  denyPairLogin(input: PairDenyRequest, options?: WriteOptions) {
    return this.write<void>("POST", "/auth/pair/deny", input, options);
  }
}

export class FamilyApiHttp extends HttpGroup implements FamilyApi {
  get(options?: ReadOptions) {
    return this.read<FamilyResponse>("/family", undefined, options);
  }

  create(input: CreateFamilyRequest, options?: WriteOptions) {
    // 服务端强制 Idempotency-Key（data-and-api §7.17）：缺省由本层生成；
    // 半注册恢复等跨请求重试必须由命令层传入同一个 key，避免首次 201 后重试命中 FAMILY_EXISTS。
    return this.writeIdempotent<FamilyResponse>("POST", "/family", input, options);
  }

  patch(input: PatchFamilyRequest, options?: WriteOptions) {
    return this.write<FamilyResponse>("PATCH", "/family", input, options);
  }

  listMembers(options?: ReadOptions) {
    return this.read<MemberListResponse>("/family/members", undefined, options);
  }

  patchMember(memberId: string, input: PatchMemberRequest, options?: WriteOptions) {
    return this.write<MemberResponse>("PATCH", `/family/members/${segment(memberId)}`, input, options);
  }

  removeMember(memberId: string, options?: WriteOptions) {
    return this.write<void>("DELETE", `/family/members/${segment(memberId)}`, undefined, options);
  }

  transferOwnership(input: OwnershipTransferRequest, options?: WriteOptions) {
    return this.writeIdempotent<void>(
      "POST",
      "/family/ownership-transfer",
      input,
      options,
    );
  }

  /** 退出家庭：路由声明了严格空对象 body，必须发 `{}`（无 body 会被安全校验判 422）。 */
  leaveFamily(options?: WriteOptions) {
    return this.write<void>("POST", "/family/leave", {}, options);
  }

  getPreferences(options?: ReadOptions) {
    return this.read<PreferencesResponse>("/me/preferences", undefined, options);
  }

  patchPreferences(input: PatchPreferencesRequest, options?: WriteOptions) {
    return this.write<PreferencesResponse>("PATCH", "/me/preferences", input, options);
  }

  listInvitations(query?: InvitationListQuery, options?: ReadOptions) {
    return this.read<InvitationListResponse>("/family/invitations", query, options);
  }

  createInvitation(input: CreateInvitationRequest, options?: WriteOptions) {
    return this.write<InvitationCreatedResponse>("POST", "/family/invitations", input, options);
  }

  revokeInvitation(invitationId: string, options?: WriteOptions) {
    return this.write<void>(
      "DELETE",
      `/family/invitations/${segment(invitationId)}`,
      undefined,
      options,
    );
  }
}

export class ExportApiHttp extends HttpGroup implements ExportApi {
  createFamilyExport(input: ExportFamilyRequest, options?: WriteOptions) {
    return this.writeIdempotent<ExportJobResponse>("POST", "/family/export", input, options);
  }

  getFamilyExport(exportJobId: string, options?: ReadOptions) {
    return this.read<ExportJobResponse>(`/family/export/${segment(exportJobId)}`, undefined, options);
  }
}
