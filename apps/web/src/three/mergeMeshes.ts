import { useLayoutEffect, type RefObject } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

interface MergeOptions {
  label?: string;
  castShadow?: boolean;
  receiveShadow?: boolean;
  interactive?: boolean;
  enabled?: boolean;
}

interface MergeEntry {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
}

function materialKey(material: THREE.MeshStandardMaterial): string {
  return [
    material.type,
    material.roughness,
    material.metalness,
    material.side,
    material.flatShading ? "flat" : "smooth",
    material.envMapIntensity,
    material.map?.uuid ?? "no-map",
  ].join("|");
}

/**
 * 把静态组内的多个 mesh 按原始材质参数分桶合批。
 * 不统一粗糙度/金属度/颜色，也不改分辨率、MSAA、阴影：每个桶沿用原材质参数，
 * 颜色通过顶点色保留，因此光照观感不变；减少的是 draw call 与材质切换。
 */
export function mergeGroupMeshes(
  group: THREE.Object3D,
  options: MergeOptions = {},
): (() => void) | undefined {
  const meshes: THREE.Mesh[] = [];
  group.traverse((object) => {
    if ((object as THREE.Mesh).isMesh) {
      const mesh = object as THREE.Mesh;
      if (mesh.visible && !mesh.userData.noMerge) meshes.push(mesh);
    }
  });
  if (meshes.length < 2) return undefined;

  group.updateWorldMatrix(true, true);
  const inverse = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const buckets = new Map<string, MergeEntry[]>();
  const hidden: { mesh: THREE.Mesh; visible: boolean; raycast: THREE.Mesh["raycast"] }[] = [];

  for (const mesh of meshes) {
    const material = mesh.material;
    if (Array.isArray(material) || !material) continue;
    if (material.transparent || material.opacity < 1) continue;
    const standard = material as THREE.MeshStandardMaterial;
    if (!standard.color) continue;

    let geometry = mesh.geometry.clone();
    if (geometry.index) geometry = geometry.toNonIndexed();
    for (const key of Object.keys(geometry.attributes)) {
      if (key !== "position" && key !== "normal" && key !== "uv") {
        geometry.deleteAttribute(key);
      }
    }
    if (!geometry.attributes.position) continue;
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    if (!geometry.attributes.uv) {
      const count = geometry.attributes.position.count;
      geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    const count = geometry.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let index = 0; index < count; index += 1) {
      colors[index * 3] = standard.color.r;
      colors[index * 3 + 1] = standard.color.g;
      colors[index * 3 + 2] = standard.color.b;
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    mesh.updateWorldMatrix(true, false);
    const local = new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld);
    geometry.applyMatrix4(local);

    const key = materialKey(standard);
    const bucket = buckets.get(key) ?? [];
    bucket.push({ geometry, material: standard });
    buckets.set(key, bucket);

    hidden.push({ mesh, visible: mesh.visible, raycast: mesh.raycast });
    mesh.visible = false;
    if (!options.interactive) mesh.raycast = () => undefined;
  }

  if (hidden.length < 2) {
    for (const entry of hidden) {
      entry.mesh.visible = entry.visible;
      entry.mesh.raycast = entry.raycast;
    }
    for (const bucket of buckets.values()) {
      for (const entry of bucket) entry.geometry.dispose();
    }
    return undefined;
  }

  const mergedMeshes: THREE.Mesh[] = [];
  const materials: THREE.Material[] = [];
  for (const bucket of buckets.values()) {
    if (bucket.length === 0) continue;
    const merged = mergeGeometries(
      bucket.map((entry) => entry.geometry),
      false,
    );
    for (const entry of bucket) entry.geometry.dispose();
    if (!merged) continue;

    const source = bucket[0].material;
    const material = source.clone();
    material.vertexColors = true;
    material.color.setRGB(1, 1, 1);
    materials.push(material);

    const mergedMesh = new THREE.Mesh(merged, material);
    mergedMesh.castShadow = options.castShadow ?? false;
    mergedMesh.receiveShadow = options.receiveShadow ?? false;
    mergedMesh.userData.merged = true;
    mergedMesh.userData.mergeLabel = options.label ?? "merged";
    if (!options.interactive) mergedMesh.raycast = () => undefined;
    group.add(mergedMesh);
    mergedMeshes.push(mergedMesh);
  }

  return () => {
    for (const mesh of mergedMeshes) {
      group.remove(mesh);
      mesh.geometry.dispose();
    }
    for (const material of materials) material.dispose();
    for (const entry of hidden) {
      entry.mesh.visible = entry.visible;
      entry.mesh.raycast = entry.raycast;
    }
  };
}

/** 在 R3F 子树提交后合并静态网格；依赖变化时重建。 */
export function useMergedGroup(
  groupRef: RefObject<THREE.Group | null>,
  deps: unknown[],
  options: MergeOptions = {},
) {
  useLayoutEffect(() => {
    // 供性能对照使用；默认永远合批，不改变画质。
    if (options.enabled === false) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("merge") === "off") return;
    if (options.label && params.get(`merge-${options.label}`) === "off") return;
    const group = groupRef.current;
    if (!group) return;
    return mergeGroupMeshes(group, options);
    // 合并只依赖显式传入的场景数据；options 由调用方保证稳定。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
