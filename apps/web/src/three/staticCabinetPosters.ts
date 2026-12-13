/**
 * 预置柜体首屏快照（由 scripts/generate-cabinet-posters.mjs 生成）。
 * 只用于真实 3D 首帧之前的即时画面；实景首帧完成后立即替换。
 * 新建/编辑过的柜体会优先使用本次会话里的最新快照。
 */
export const STATIC_CABINET_POSTERS: Record<string, string> = {
  "cab-wardrobe": "/static/img/posters/cab-wardrobe.webp",
  "cab-drawer": "/static/img/posters/cab-drawer.webp",
  "cab-kitchen": "/static/img/posters/cab-kitchen.webp",
  "cab-bookshelf": "/static/img/posters/cab-bookshelf.webp",
  "cab-shoe": "/static/img/posters/cab-shoe.webp",
};
