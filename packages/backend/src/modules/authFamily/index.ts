/**
 * 认证与家庭域（authFamily）后端模块。
 *
 * 职责：对外暴露认证服务、家庭服务、数据库会话解析器与 WebAuthn 端口；API 组合根把
 * `createSessionAuthResolver` 注入会话解析器、把两个 service 注入依赖容器后由路由消费。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.1–7.2；
 * `docs/architecture/backend/auth-and-security.md` §5–§10；backend.md §4.1。
 */
export { AuthService, type AuthServiceOptions, type CreatedSession } from './auth-service.js';
export { isUniqueViolation, maskIp, normalizeSettings,  } from './support.js';
export { EVENTS } from './events.js';
export { insertAuditLog, type AuditInput } from './repository-common.js';
export {
  deleteExpiredThrottle,
  deleteExpiredThrottleBatch,
} from './repository-throttle.js';
export {
  AuthFamilyError,
  challengeInvalid,
  domainConflict,
  familyExists,
  familyNotFound,
  invalidCredentials,
  invitationExhausted,
  invitationInvalid,
  loginIdTaken,
  rateLimited,
  resourceNotFound,
  roleForbidden,
  versionConflict,
} from './errors.js';
export {
  accountKeyForLoginId,
  accountKeyForUser,
  AuthThrottle,
  isCountableAuthFailure,
  progressiveLockSeconds,
  requiredAccountSources,
  type AuthFailureSurface,
  type AuthThrottleCheck,
  type AuthThrottleFailure,
  type AuthThrottleFailureResult,
} from './auth-throttle.js';
export { FamilyService, deepMerge, type FamilyServiceOptions } from './family-service.js';
export {
  FAMILY_DELETION_BATCH_LIMIT,
  FAMILY_DELETION_TRANSACTION_TIMEOUT_MS,
  FamilyDeletionCleanup,
  createFamilyDeletionCleanup,
  deleteDueFamilyBatchInTransaction,
  type FamilyDeletionBatchResult,
  type FamilyDeletionCleanupOptions,
  type FamilyDeletionSummary,
} from './family-deletion.js';
export {
  createSessionAuthResolver,
  toRequestMeta,
  type SessionAuthResolver,
  type SessionAuthResolverOptions,
} from './session-resolver.js';
export {
  deleteExpiredPairRequestsBatch,
  type PairRequestRow,
} from './repository-pair.js';
export {
  buildPairQrPayload,
  parsePairPcContext,
  summarizeUserAgent,
  type PairPcContextValue,
} from './pair.js';
export {
  PAIR_CHALLENGE_TTL_MS,
  PAIR_MAX_PENDING_PER_IP,
  PAIR_POLL_INTERVAL_SECONDS,
  PAIR_TTL_MS,
  USER_CODE_ALPHABET,
  USER_CODE_LENGTH,
  formatUserCode,
  generateUserCode,
  generateUserHandle,
  normalizeUserCode,
  type RecoveryCodeHashKind,
} from './types.js';
export {
  buildClearSessionCookie,
  buildSessionCookie,
  CHALLENGE_TTL_MS,
  INSECURE_SESSION_COOKIE_NAME,
  RECOVERY_CODE_COUNT,
  SESSION_COOKIE_NAME,
  sessionCookieName,
  challengeFromId,
  generateRecoveryCode,
  generateToken,
  hashSecret,
  normalizeRecoveryCode,
  readSessionCookie,
  sessionExpiresAt,
  type AuthenticatedSession,
  type RequestMeta,
  type SessionCookieOptions,
} from './types.js';
export {
  base64UrlToBuffer,
  bufferToBase64Url,
  createSimpleWebAuthnPort,
  readCredentialId,
  type VerifiedAuthentication,
  type VerifiedRegistration,
  type WebAuthnPort,
} from './web-authn.js';
export { createLabelFamilyReader } from './family-label-reader.js';
