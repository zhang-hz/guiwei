/**
 * 临时 three 类型声明（本包尚未链接 `@types/three`；根 devDependencies 不含）。
 *
 * 只声明本包用到的类/常量，成员用索引签名放宽；运行时行为由集成测试保证。
 * 接入 `@types/three`/`@types/three-stdlib` 后删除本文件即可恢复强类型。
 */
declare module "three" {
  export class Object3D {
    constructor(...args: any[]);
    [key: string]: any;
  }
  export class Group extends Object3D {}
  export class Scene extends Object3D {}
  export class Mesh extends Object3D {
    constructor(...args: any[]);
  }
  export class Camera extends Object3D {}
  export class OrthographicCamera extends Camera {
    constructor(...args: any[]);
  }
  export class PerspectiveCamera extends Camera {
    constructor(...args: any[]);
  }
  export class WebGLRenderer {
    constructor(...args: any[]);
    [key: string]: any;
  }
  export class Vector2 {
    constructor(x?: number, y?: number);
    [key: string]: any;
  }
  export class Vector3 {
    constructor(x?: number, y?: number, z?: number);
    [key: string]: any;
  }
  export class Color {
    constructor(color?: any);
    [key: string]: any;
  }
  export class Box3 {
    constructor(...args: any[]);
    [key: string]: any;
  }
  export class Matrix4 {
    constructor(...args: any[]);
    [key: string]: any;
  }
  export class BufferGeometry {
    constructor(...args: any[]);
    [key: string]: any;
  }
  export class Shape {
    constructor(...args: any[]);
    [key: string]: any;
  }
  export class ExtrudeGeometry extends BufferGeometry {
    constructor(...args: any[]);
  }
  export class BoxGeometry extends BufferGeometry {
    constructor(...args: any[]);
  }
  export class CylinderGeometry extends BufferGeometry {
    constructor(...args: any[]);
  }
  export class SphereGeometry extends BufferGeometry {
    constructor(...args: any[]);
  }
  export class LatheGeometry extends BufferGeometry {
    constructor(...args: any[]);
  }
  export class TorusGeometry extends BufferGeometry {
    constructor(...args: any[]);
  }
  export class CircleGeometry extends BufferGeometry {
    constructor(...args: any[]);
  }
  export class RingGeometry extends BufferGeometry {
    constructor(...args: any[]);
  }
  export class BufferAttribute {
    constructor(...args: any[]);
    [key: string]: any;
  }
  export class Float32BufferAttribute extends BufferAttribute {
    constructor(...args: any[]);
  }
  export class Material {
    constructor(...args: any[]);
    [key: string]: any;
  }
  export class MeshBasicMaterial extends Material {
    constructor(...args: any[]);
  }
  export class MeshStandardMaterial extends Material {
    constructor(...args: any[]);
  }
  export class Light extends Object3D {
    constructor(...args: any[]);
  }
  export class AmbientLight extends Light {
    constructor(...args: any[]);
  }
  export class HemisphereLight extends Light {
    constructor(...args: any[]);
  }
  export class DirectionalLight extends Light {
    constructor(...args: any[]);
  }
  export const ACESFilmicToneMapping: number;
  export const NoToneMapping: number;
  export const SRGBColorSpace: string;
  export const LinearSRGBColorSpace: string;
  export const REVISION: string;
}

declare module "three-stdlib" {
  export function toCreasedNormals(geometry: any, creaseAngle?: number): any;
}
