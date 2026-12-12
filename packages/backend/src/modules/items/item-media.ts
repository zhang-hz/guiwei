import type { PatchItemModelRequest, UpdatePhotoRequest } from '@guiwei/shared';

import { countItemPhotos, deleteItemPhoto, getItem, insertItemEvent, insertItemPhotos, listItemPhotos, setFavorite, updateItemPhoto } from './repository.js';
import type { Queryable } from './repository.js';
import { itemDto, photoDto } from './item-dto.js';
import { resolveItemModelForRow } from './item-model-resolution.js';
import { ItemBindingError } from './model-binding-port.js';
import { bindItemModel, clearItemModelBinding } from './item-model-binding.js';
import { ItemServiceCore, itemNotFound, photoLimitExceeded, type ItemMeta, type ItemScope } from './item-core.js';

export class ItemMediaMethods extends ItemServiceCore {
  /** 收藏切换（成员级）。 */
  async setFavorite(scope: ItemScope, itemId: string, isFavorite: boolean, meta: ItemMeta): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const row = await getItem(tx, scope.familyId, itemId, scope.memberId);
      if (row === null) throw itemNotFound();
      await setFavorite(tx, scope.memberId, itemId, isFavorite, now);
      return { itemId, isFavorite, version: row.version };
    });
  }

  /** 添加照片（总量 ≤10；不部分写入）。 */
  async addPhotos(scope: ItemScope, itemId: string, fileIds: readonly string[], meta: ItemMeta): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const row = await getItem(tx, scope.familyId, itemId, scope.memberId);
      if (row === null) throw itemNotFound();
      const existing = await countItemPhotos(tx, itemId);
      if (existing + fileIds.length > 10) throw photoLimitExceeded();
      await insertItemPhotos(tx, scope.familyId, itemId, fileIds, existing, now);
      await this.attachPhotos(tx, itemId, fileIds);
      return { photos: (await this.photosOf(tx, itemId)) };
    });
  }

  /** 更新照片排序/主图。 */
  async updatePhoto(scope: ItemScope, itemId: string, photoId: string, patch: UpdatePhotoRequest, meta: ItemMeta): Promise<Record<string, unknown>> {
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const row = await getItem(tx, scope.familyId, itemId, scope.memberId);
      if (row === null) throw itemNotFound();
      await updateItemPhoto(tx, itemId, photoId, patch);
      return { photos: await this.photosOf(tx, itemId) };
    });
  }

  /** 删除照片（主图自动顺延为最小 sort_order）。 */
  async deletePhoto(scope: ItemScope, itemId: string, photoId: string, meta: ItemMeta): Promise<Record<string, unknown>> {
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const row = await getItem(tx, scope.familyId, itemId, scope.memberId);
      if (row === null) throw itemNotFound();
      const photosBefore = await listItemPhotos(tx, itemId);
      const target = photosBefore.find((photo) => photo.id === photoId);
      await deleteItemPhoto(tx, itemId, photoId);
      if (target !== undefined) {
        await this.detachPhotos(tx, itemId, [target.file_id]);
      }
      return { photos: await this.photosOf(tx, itemId) };
    });
  }

  /** 照片列表 DTO。 */
  private async photosOf(tx: Queryable, itemId: string): Promise<Array<Record<string, unknown>>> {
    const photos = await listItemPhotos(tx as never, itemId);
    return photos.map((photo, index) => photoDto(photo, index === 0, this.photoUrls()));
  }

  /**
   * 绑定/换绑/清除物品模型（`If-Match` 版本前置；不删除物品）。
   *
   * 规则：目标 `revisionDigest` 必须是模型当前发布 revision（或物品已绑定的 revision，重复提交幂等）；
   * 模型可见性（system / 本家庭）与内容可用性由模型库只读适配校验；同事务写入绑定与历史事件，
   * 失败整体回滚并保留原绑定。`modelId=null && revisionDigest=null` 表示解绑。
   *
   * @param scope 家庭/成员作用域。
   * @param itemId 物品 id。
   * @param input 绑定请求（modelId/revisionDigest/overrides）。
   * @param expectedVersion `If-Match` 期望版本。
   * @param meta 请求元信息。
   * @returns 更新后的物品 DTO。
   * @throws {@link ItemDomainError} 404 不可见；422 规则/内容不满足；409 版本冲突。
   */
  async patchModel(
    scope: ItemScope,
    itemId: string,
    input: PatchItemModelRequest,
    expectedVersion: number,
    meta: ItemMeta,
  ): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const row = await getItem(tx, scope.familyId, itemId, scope.memberId);
      if (row === null || row.deleted_at !== null) throw itemNotFound();
      if (row.version !== expectedVersion) {
        return this.raiseConflict(tx, scope, itemId);
      }
      if (input.modelId === null) {
        try {
          await clearItemModelBinding(tx, {
            familyId: scope.familyId,
            itemId,
            actorUserId: scope.userId,
            expectedVersion,
          });
        } catch (error) {
          if (error instanceof ItemBindingError && error.code === 'CONFLICT') {
            return this.raiseConflict(tx, scope, itemId);
          }
          throw error;
        }
        await insertItemEvent(tx, {
          familyId: scope.familyId,
          itemId,
          eventType: 'model_changed',
          payload: { modelId: null, revisionDigest: null },
          actorUserId: scope.userId,
          requestId: meta.requestId,
          now,
        });
      } else {
        try {
          await bindItemModel(tx, {
            familyId: scope.familyId,
            itemId,
            actorUserId: scope.userId,
            modelId: input.modelId,
            revisionDigest: input.revisionDigest as string,
            overrides: input.overrides ?? row.model_override,
            currentBinding: {
              modelRevision: row.model_revision,
              revisionDigest: row.model_revision_digest,
            },
            expectedVersion,
          });
        } catch (error) {
          if (error instanceof ItemBindingError && error.code === 'CONFLICT') {
            return this.raiseConflict(tx, scope, itemId);
          }
          throw error;
        }
        await insertItemEvent(tx, {
          familyId: scope.familyId,
          itemId,
          eventType: 'model_changed',
          payload: {
            modelId: input.modelId,
            revisionDigest: input.revisionDigest,
            overrides: input.overrides ?? row.model_override,
          },
          actorUserId: scope.userId,
          requestId: meta.requestId,
          now,
        });
      }
      const detail = await getItem(tx, scope.familyId, itemId, scope.memberId);
      const resolution = await resolveItemModelForRow(
        tx as never,
        scope.familyId,
        detail!,
      );
      return {
        item: await this.decorateItem(
          scope,
          await itemDto(tx as never, detail!, this.photoUrls(), resolution),
        ),
      };
    });
  }
}
