/**
 * 物品渲染包围盒测量。
 *
 * 职责：从 ItemMesh 当前挂载的 Clay 渲染子树量出物品局部坐标系下的包围盒（cm），供
 * `pickScene` 构造与可见几何一致的命中体。测量结果不乘 `placement.scale`，由拾取层按
 * 每个摆放位置的缩放换算；兜底占位 IR、绑定模型加载中 / 失败回退、绑定模型就绪共用本路径。
 *
 * 边界：不构建几何、不读取 IR 元数据，只读取已提交到场景树的 mesh 几何包围盒；
 * 不处理 WebGL、材质与颜色。依赖方向：仅 three 数学与 `./pick` 的结果类型。
 *
 * 关键不变量：测量坐标系为传入根节点的局部坐标系（根节点自身的世界矩阵被消去），
 * 因此父级的位移 / 旋转 / 缩放不会进入尺寸；根节点下任一 mesh 的几何变化都需重新测量。
 */
import * as THREE from "three";

import type { ItemRenderBounds } from "./pick";

/**
 * 量出渲染子树在根节点局部坐标系中的包围盒。
 *
 * @param root 待测量的渲染根节点（ItemMesh 内的 Clay 子树包装组）
 * @returns 尺寸与中心（cm，根节点局部坐标）；没有有效 mesh 或包围盒为空时返回 null
 */
export function measureItemRenderBounds(root: THREE.Object3D): ItemRenderBounds | null {
  root.updateWorldMatrix(true, true);
  const inverseRoot = root.matrixWorld.clone().invert();
  const relative = new THREE.Matrix4();
  const union = new THREE.Box3();
  const transformed = new THREE.Box3();
  let meshCount = 0;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    if (mesh.geometry.boundingBox === null) mesh.geometry.computeBoundingBox();
    const geometryBox = mesh.geometry.boundingBox;
    if (geometryBox === null) return;
    relative.multiplyMatrices(inverseRoot, mesh.matrixWorld);
    transformed.copy(geometryBox).applyMatrix4(relative);
    union.union(transformed);
    meshCount += 1;
  });
  if (meshCount === 0 || union.isEmpty()) return null;
  const size = union.getSize(new THREE.Vector3());
  const center = union.getCenter(new THREE.Vector3());
  return {
    size: [size.x, size.y, size.z],
    center: [center.x, center.y, center.z],
  };
}
