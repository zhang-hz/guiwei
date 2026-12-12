/**
 * Clay Kit 沙箱运行时片段（编译器读取 `dist/runtime.cjs`，接在 sandbox-child 预置的
 * `exports`/`module`/`__propsJson` 之后注入同一个 `node:vm` context）。
 *
 * 职责：在受限 context 内提供 15 个组件工厂、`shade`/`palette`、JSX 工厂与 CommonJS 外壳，
 * 使转译后的用户配方无需宿主对象即可产出 Clay IR v2。
 *
 * 边界：不做几何/三角形/渲染/DOM/IO；不记录颜色 provenance（`paletteRemap` 由编译器从
 * 规范化 IR 反解，避免运行时旁路成为第二套 IR 语义）；不做结构规范化（编译器 normalize 负责）。
 *
 * 依赖方向：只依赖自身；不得 require 除 `@guiwei/clay-kit` 外的模块。运行时与本包 TypeScript
 * 组件语义必须逐字段一致，由 `runtime.test.ts` 对拍；本文件是经典脚本而非 ESM，由 tsc
 * `allowJs` 原样复制到 `dist/runtime.js`。
 *
 * 关键不变量：所有输出为纯 JSON；非法参数抛 `CLAY_*` 前缀错误；不含宿主 API。
 */
(function () {
  'use strict';

  var globalScope = globalThis;
  var props = typeof globalScope.__propsJson === 'string' ? JSON.parse(globalScope.__propsJson) : {};
  var primaryColor = '#d8c7b2';
  var semantic = {
    paper: '#f2ecdf',
    ink: '#2d3138',
    light: '#fffaf0',
    dark: '#2a2118',
    rubber: '#3b3732',
    glow: '#ffcf70',
  };
  var WHITE = '#fffaf0';
  var DEEP = '#2a2118';
  var HEX_PATTERN = /^#[0-9a-f]{6}$/;
  primaryColor = normalizeColor(props.color, '#d8c7b2');

  function normalizeColor(value, fallback) {
    if (typeof value === 'string' && HEX_PATTERN.test(value.toLowerCase())) {
      return value.toLowerCase();
    }
    return fallback;
  }

  function readNumber(value, prop) {
    if (typeof value !== 'number' || !isFinite(value)) {
      throw new Error('CLAY_IR_NUMBER_INVALID: ' + prop + ' 必须是有限数字');
    }
    return value;
  }

  function readPositive(value, prop) {
    var numeric = readNumber(value, prop);
    if (numeric <= 0) {
      throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + ' 必须 > 0');
    }
    return numeric;
  }

  function readNonNegative(value, prop) {
    var numeric = readNumber(value, prop);
    if (numeric < 0) {
      throw new Error('CLAY_IR_RADIUS_INVALID: ' + prop + ' 必须 >= 0');
    }
    return numeric;
  }

  function readInRange(value, prop, min, max) {
    var numeric = readNumber(value, prop);
    if (numeric < min || numeric > max) {
      throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + ' 必须在 ' + min + '–' + max + ' 内');
    }
    return numeric;
  }

  function readIntegerInRange(value, prop, min, max) {
    var numeric = readInRange(value, prop, min, max);
    if (Math.floor(numeric) !== numeric) {
      throw new Error('CLAY_IR_SEGMENTS_INVALID: ' + prop + ' 必须是整数');
    }
    return numeric;
  }

  function readVec2(value, prop, positive) {
    if (!Array.isArray(value) || value.length !== 2) {
      throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + ' 必须是 [x, y]');
    }
    var mapped = value.map(function (entry, index) {
      if (typeof entry !== 'number' || !isFinite(entry)) {
        throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + '[' + index + '] 必须是有限数字');
      }
      return entry;
    });
    if (positive && mapped.some(function (entry) { return entry <= 0; })) {
      throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + ' 必须是两个正数');
    }
    return mapped;
  }

  function readVec3(value, prop, positive) {
    if (!Array.isArray(value) || value.length !== 3) {
      throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + ' 必须是 [x, y, z]');
    }
    var mapped = value.map(function (entry, index) {
      if (typeof entry !== 'number' || !isFinite(entry)) {
        throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + '[' + index + '] 必须是有限数字');
      }
      return entry;
    });
    if (positive && mapped.some(function (entry) { return entry <= 0; })) {
      throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + ' 必须为正数向量');
    }
    return mapped;
  }

  function readHex(value, prop) {
    if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) {
      throw new Error('CLAY_IR_COLOR_INVALID: ' + prop + ' 颜色必须是 #RRGGBB');
    }
    return value.toLowerCase();
  }

  function snap4(value) {
    var rounded = Math.round(value * 10000) / 10000;
    return rounded === 0 ? 0 : rounded;
  }

  function snapVec3(value) {
    return [snap4(value[0]), snap4(value[1]), snap4(value[2])];
  }

  function assertPathGeometry(points, prop, snapped) {
    var seen = {};
    for (var index = 0; index < points.length; index += 1) {
      var point = snapped ? snapVec3(points[index]) : points[index];
      var key = point[0] + ',' + point[1] + ',' + point[2];
      if (Object.prototype.hasOwnProperty.call(seen, key)) {
        throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + '[' + index + '] 与 ' + prop + '[' + seen[key] + '] 重复（路径不允许重复点）');
      }
      seen[key] = index;
      if (index > 0) {
        var previous = snapped ? snapVec3(points[index - 1]) : points[index - 1];
        if (previous[0] === point[0] && previous[1] === point[1] && previous[2] === point[2]) {
          throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + '[' + index + '] 与 ' + prop + '[' + (index - 1) + '] 构成零长度段');
        }
      }
    }
  }

  function assertStrapFrames(points, up) {
    var upLength = Math.sqrt(up[0] * up[0] + up[1] * up[1] + up[2] * up[2]);
    if (upLength === 0) {
      throw new Error('CLAY_IR_FIELD_INVALID: up 不能是零向量（无法确定带宽方向）');
    }
    for (var index = 0; index < points.length; index += 1) {
      var before = points[Math.max(0, index - 1)];
      var after = points[Math.min(points.length - 1, index + 1)];
      var tx = after[0] - before[0];
      var ty = after[1] - before[1];
      var tz = after[2] - before[2];
      var tangentLength = Math.sqrt(tx * tx + ty * ty + tz * tz);
      if (tangentLength === 0) {
        throw new Error('CLAY_IR_FIELD_INVALID: points[' + index + '] 前后点重合，无法确定切线');
      }
      var cx = up[1] * tz - up[2] * ty;
      var cy = up[2] * tx - up[0] * tz;
      var cz = up[0] * ty - up[1] * tx;
      var crossLength = Math.sqrt(cx * cx + cy * cy + cz * cz);
      if (crossLength <= 1e-6 * upLength * tangentLength) {
        throw new Error('CLAY_IR_FIELD_INVALID: up 与 points[' + index + '] 处切线平行，无法确定带宽方向');
      }
    }
  }

  function readPathPoints(value, prop, min, max) {
    if (!Array.isArray(value)) {
      throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + ' 必须是 [x,y,z] 点列');
    }
    if (value.length < min || value.length > max) {
      throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + ' 点数必须在 ' + min + '–' + max + ' 内');
    }
    var points = value.map(function (point, index) {
      return readVec3(point, prop + '[' + index + ']', false);
    });
    assertPathGeometry(points, prop, false);
    assertPathGeometry(points, prop, true);
    return points;
  }

  function readEnum(value, prop, allowed, fallback) {
    if (value === undefined) {
      return fallback;
    }
    if (typeof value !== 'string' || allowed.indexOf(value) === -1) {
      throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + ' 必须是 ' + allowed.join('/'));
    }
    return value;
  }

  function readScale(value) {
    if (typeof value === 'number') {
      var numeric = readPositive(value, 'scale');
      return [numeric, numeric, numeric];
    }
    return readVec3(value, 'scale', true);
  }

  function buildTransform(props) {
    var hasRotation = props.rotation !== undefined;
    var hasRotationDeg = props.rotationDeg !== undefined;
    if (hasRotation && hasRotationDeg) {
      throw new Error('CLAY_IR_TRANSFORM_INVALID: rotation 与 rotationDeg 只能二选一');
    }
    var position = props.position === undefined ? [0, 0, 0] : readVec3(props.position, 'position', false);
    var rotation = [0, 0, 0];
    if (hasRotation) {
      rotation = readVec3(props.rotation, 'rotation', false);
    } else if (hasRotationDeg) {
      rotation = readVec3(props.rotationDeg, 'rotationDeg', false).map(function (degree) {
        return (degree * Math.PI) / 180;
      });
    }
    return {
      position: position,
      rotation: rotation,
      scale: props.scale === undefined ? [1, 1, 1] : readScale(props.scale),
    };
  }

  function buildMaterial(props) {
    var material = {
      color: readHex(props.color, 'color'),
      roughness: props.roughness === undefined ? 0.86 : readInRange(props.roughness, 'roughness', 0, 1),
      metalness: props.metalness === undefined ? 0 : readInRange(props.metalness, 'metalness', 0, 1),
    };
    if (props.emissive !== undefined) {
      material.emissive = readHex(props.emissive, 'emissive');
      material.emissiveIntensity = props.emissiveIntensity === undefined ? 1 : readInRange(props.emissiveIntensity, 'emissiveIntensity', 0, 2);
      return material;
    }
    if (props.opacity !== undefined) {
      material.opacity = readInRange(props.opacity, 'opacity', 0.01, 1);
    }
    return material;
  }

  function flattenChildren(value, out) {
    if (value === null || value === undefined || value === false || value === true) {
      return out;
    }
    if (Array.isArray(value)) {
      for (var index = 0; index < value.length; index += 1) {
        flattenChildren(value[index], out);
      }
      return out;
    }
    if (typeof value !== 'object') {
      throw new Error('CLAY_IR_FIELD_INVALID: children 只允许 Clay Kit 组件');
    }
    out.push(value);
    return out;
  }

  function Group(props) {
    var children = flattenChildren(props.children, []);
    if (children.length === 0) {
      throw new Error('CLAY_IR_FIELD_INVALID: group 至少需要 1 个子节点');
    }
    return { kind: 'group', transform: buildTransform(props), children: children };
  }

  function Box(props) {
    var size = readVec3(props.size, 'size', true);
    var minDim = Math.min(size[0], size[1], size[2]);
    var requestedChamfer = props.chamfer === undefined ? 0 : readNonNegative(props.chamfer, 'chamfer');
    var requestedRadius = props.radius === undefined ? (requestedChamfer > 0 ? 0 : 0.6) : readNonNegative(props.radius, 'radius');
    if (requestedRadius > 0 && requestedChamfer > 0) {
      throw new Error('CLAY_IR_FIELD_INVALID: chamfer 与 radius 只能二选一');
    }
    var radius = requestedRadius === 0 ? 0 : Math.min(requestedRadius, minDim / 2.2);
    var chamfer = requestedChamfer === 0 ? 0 : Math.min(requestedChamfer, minDim / 4);
    var smoothness = props.smoothness === undefined ? 3 : readIntegerInRange(props.smoothness, 'smoothness', 1, 6);
    return {
      kind: 'box',
      size: size,
      radius: radius,
      chamfer: chamfer,
      smoothness: smoothness,
      transform: buildTransform(props),
      material: buildMaterial(props),
    };
  }

  function Cyl(props) {
    var radiusTop = props.radiusTop === undefined ? (props.radius === undefined ? 3 : readNonNegative(props.radius, 'radius')) : readNonNegative(props.radiusTop, 'radiusTop');
    var radius = props.radius === undefined ? radiusTop : readNonNegative(props.radius, 'radius');
    var height = props.height === undefined ? 10 : readPositive(props.height, 'height');
    var segments = props.segments === undefined ? 24 : readIntegerInRange(props.segments, 'segments', 3, 96);
    return {
      kind: 'cylinder',
      radius: radius,
      radiusTop: radiusTop,
      height: height,
      segments: segments,
      transform: buildTransform(props),
      material: buildMaterial(props),
    };
  }

  function Sphere(props) {
    var radius = props.radius === undefined ? 4 : readPositive(props.radius, 'radius');
    var widthSegments = props.widthSegments === undefined ? 20 : readIntegerInRange(props.widthSegments, 'widthSegments', 3, 96);
    var heightSegments = props.heightSegments === undefined ? 16 : readIntegerInRange(props.heightSegments, 'heightSegments', 2, 96);
    var thetaStart = props.thetaStart === undefined ? 0 : readInRange(props.thetaStart, 'thetaStart', 0, Math.PI);
    var thetaLength = props.thetaLength === undefined ? Math.PI : readInRange(props.thetaLength, 'thetaLength', Number.EPSILON, Math.PI);
    if (thetaStart + thetaLength > Math.PI + 1e-4) {
      throw new Error('CLAY_IR_FIELD_INVALID: thetaStart + thetaLength 不能超过 π');
    }
    return {
      kind: 'sphere',
      radius: radius,
      widthSegments: widthSegments,
      heightSegments: heightSegments,
      thetaStart: thetaStart,
      thetaLength: thetaLength,
      transform: buildTransform(props),
      material: buildMaterial(props),
    };
  }

  function Lathe(props) {
    if (!Array.isArray(props.points) || props.points.length < 2 || props.points.length > 64) {
      throw new Error('CLAY_IR_FIELD_INVALID: Lathe.points 必须是 2–64 个 [radius,y]');
    }
    var points = props.points.map(function (point, index) {
      if (!Array.isArray(point) || point.length !== 2) {
        throw new Error('CLAY_IR_FIELD_INVALID: Lathe.points[' + index + '] 必须是 [radius,y]');
      }
      return [readNonNegative(point[0], 'points[' + index + '][0]'), readNumber(point[1], 'points[' + index + '][1]')];
    });
    var segments = props.segments === undefined ? 28 : readIntegerInRange(props.segments, 'segments', 3, 96);
    return { kind: 'lathe', points: points, segments: segments, transform: buildTransform(props), material: buildMaterial(props) };
  }

  function Torus(props) {
    var radius = props.radius === undefined ? 5 : readPositive(props.radius, 'radius');
    var tube = props.tube === undefined ? 1 : readPositive(props.tube, 'tube');
    var radialSegments = props.radialSegments === undefined ? 8 : readIntegerInRange(props.radialSegments, 'radialSegments', 3, 48);
    var tubularSegments = props.tubularSegments === undefined ? 24 : readIntegerInRange(props.tubularSegments, 'tubularSegments', 3, 128);
    var arc = props.arc === undefined ? Math.PI * 2 : readInRange(props.arc, 'arc', Number.EPSILON, Math.PI * 2);
    return {
      kind: 'torus',
      radius: radius,
      tube: tube,
      radialSegments: radialSegments,
      tubularSegments: tubularSegments,
      arc: arc,
      transform: buildTransform(props),
      material: buildMaterial(props),
    };
  }

  function Circle(props) {
    var radius = props.radius === undefined ? 5 : readPositive(props.radius, 'radius');
    var innerRadius = props.innerRadius === undefined ? 0 : readNonNegative(props.innerRadius, 'innerRadius');
    if (innerRadius >= radius) {
      throw new Error('CLAY_IR_RADIUS_INVALID: innerRadius 必须小于 radius');
    }
    var segments = props.segments === undefined ? 24 : readIntegerInRange(props.segments, 'segments', 3, 96);
    return {
      kind: 'circle',
      radius: radius,
      innerRadius: innerRadius,
      segments: segments,
      transform: buildTransform(props),
      material: buildMaterial(props),
    };
  }

  function readContour(value, prop) {
    if (!Array.isArray(value)) {
      throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + ' 必须是点列');
    }
    var points = value.map(function (point, index) {
      if (!Array.isArray(point) || point.length !== 2) {
        throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + '[' + index + '] 必须是 [x,y]');
      }
      return [readNumber(point[0], prop + '[' + index + '][0]'), readNumber(point[1], prop + '[' + index + '][1]')];
    });
    if (points.length > 1) {
      var first = points[0];
      var last = points[points.length - 1];
      if (first[0] === last[0] && first[1] === last[1]) {
        points.pop();
      }
    }
    if (points.length < 3 || points.length > 64) {
      throw new Error('CLAY_IR_FIELD_INVALID: ' + prop + ' 点数必须在 3–64 内（不含闭合重复点）');
    }
    return points;
  }

  function Plate(props) {
    var points = readContour(props.points, 'points');
    var holesRaw = props.holes === undefined ? [] : props.holes;
    if (!Array.isArray(holesRaw) || holesRaw.length > 8) {
      throw new Error('CLAY_IR_FIELD_INVALID: holes 必须是最多 8 个孔洞轮廓');
    }
    var holes = holesRaw.map(function (hole, index) {
      return readContour(hole, 'holes[' + index + ']');
    });
    var thickness = props.thickness === undefined ? 0.6 : readPositive(props.thickness, 'thickness');
    return {
      kind: 'plate',
      points: points,
      holes: holes,
      thickness: thickness,
      transform: buildTransform(props),
      material: buildMaterial(props),
    };
  }

  function Wedge(props) {
    var size = readVec2(props.size, 'size', true);
    var height = props.height === undefined ? 5 : readPositive(props.height, 'height');
    var frontHeight = props.frontHeight === undefined ? 0 : readNonNegative(props.frontHeight, 'frontHeight');
    if (frontHeight >= height) {
      throw new Error('CLAY_IR_FIELD_INVALID: frontHeight 必须小于 height');
    }
    return {
      kind: 'wedge',
      size: size,
      height: height,
      frontHeight: frontHeight,
      transform: buildTransform(props),
      material: buildMaterial(props),
    };
  }

  function Capsule(props) {
    var radius = props.radius === undefined ? 1.5 : readPositive(props.radius, 'radius');
    var length = props.length === undefined ? 4 : readNonNegative(props.length, 'length');
    var radialSegments = props.radialSegments === undefined ? 24 : readIntegerInRange(props.radialSegments, 'radialSegments', 3, 96);
    var capSegments = props.capSegments === undefined ? 8 : readIntegerInRange(props.capSegments, 'capSegments', 2, 32);
    return {
      kind: 'capsule',
      radius: radius,
      length: length,
      radialSegments: radialSegments,
      capSegments: capSegments,
      transform: buildTransform(props),
      material: buildMaterial(props),
    };
  }

  function Tube(props) {
    var outerRadius = props.outerRadius === undefined ? 3 : readPositive(props.outerRadius, 'outerRadius');
    var innerRadius = props.innerRadius === undefined ? 2 : readPositive(props.innerRadius, 'innerRadius');
    if (innerRadius >= outerRadius) {
      throw new Error('CLAY_IR_RADIUS_INVALID: innerRadius 必须小于 outerRadius');
    }
    var height = props.height === undefined ? 10 : readPositive(props.height, 'height');
    var segments = props.segments === undefined ? 24 : readIntegerInRange(props.segments, 'segments', 3, 96);
    return {
      kind: 'tube',
      outerRadius: outerRadius,
      innerRadius: innerRadius,
      height: height,
      segments: segments,
      transform: buildTransform(props),
      material: buildMaterial(props),
    };
  }

  function Cable(props) {
    var points = readPathPoints(props.points, 'points', 2, 32);
    var radius = readPositive(props.radius, 'radius');
    var cap = readEnum(props.cap, 'cap', ['flat', 'round', 'none'], 'flat');
    var radialSegments = props.radialSegments === undefined ? 12 : readIntegerInRange(props.radialSegments, 'radialSegments', 3, 24);
    var capSegments = props.capSegments === undefined ? 4 : readIntegerInRange(props.capSegments, 'capSegments', 2, 8);
    return {
      kind: 'cable',
      points: points,
      radius: radius,
      cap: cap,
      radialSegments: radialSegments,
      capSegments: capSegments,
      transform: buildTransform(props),
      material: buildMaterial(props),
    };
  }

  function Strap(props) {
    var points = readPathPoints(props.points, 'points', 2, 32);
    var width = readPositive(props.width, 'width');
    var thickness = readPositive(props.thickness, 'thickness');
    var up = props.up === undefined ? [0, 1, 0] : readVec3(props.up, 'up', false);
    var cap = readEnum(props.cap, 'cap', ['flat', 'none'], 'flat');
    assertStrapFrames(points, up);
    assertStrapFrames(points.map(snapVec3), snapVec3(up));
    return {
      kind: 'strap',
      points: points,
      width: width,
      thickness: thickness,
      up: up,
      cap: cap,
      transform: buildTransform(props),
      material: buildMaterial(props),
    };
  }

  function Frame(props) {
    var width = readPositive(props.width, 'width');
    var height = readPositive(props.height, 'height');
    var cornerRadius = readNonNegative(props.cornerRadius, 'cornerRadius');
    var rimWidth = readPositive(props.rimWidth, 'rimWidth');
    var depth = readPositive(props.depth, 'depth');
    var half = Math.min(width, height) / 2;
    if (cornerRadius > half) {
      throw new Error('CLAY_IR_FIELD_INVALID: cornerRadius 必须 <= min(width,height)/2');
    }
    if (rimWidth >= half) {
      throw new Error('CLAY_IR_FIELD_INVALID: rimWidth 必须小于 min(width,height)/2（否则内轮廓非正）');
    }
    var cornerSegments = props.cornerSegments === undefined ? 6 : readIntegerInRange(props.cornerSegments, 'cornerSegments', 2, 16);
    return {
      kind: 'frame',
      width: width,
      height: height,
      cornerRadius: cornerRadius,
      rimWidth: rimWidth,
      depth: depth,
      cornerSegments: cornerSegments,
      transform: buildTransform(props),
      material: buildMaterial(props),
    };
  }

  function Coil(props) {
    var radius = readPositive(props.radius, 'radius');
    var wireRadius = readPositive(props.wireRadius, 'wireRadius');
    var turns = readPositive(props.turns, 'turns');
    if (turns > 20) {
      throw new Error('CLAY_IR_FIELD_INVALID: turns 不能超过 20');
    }
    var pitch = readPositive(props.pitch, 'pitch');
    var segmentsPerTurn = props.segmentsPerTurn === undefined ? 16 : readIntegerInRange(props.segmentsPerTurn, 'segmentsPerTurn', 4, 64);
    var radialSegments = props.radialSegments === undefined ? 12 : readIntegerInRange(props.radialSegments, 'radialSegments', 3, 24);
    var cap = readEnum(props.cap, 'cap', ['flat', 'round', 'none'], 'flat');
    var capSegments = props.capSegments === undefined ? 4 : readIntegerInRange(props.capSegments, 'capSegments', 2, 8);
    var handedness = readEnum(props.handedness, 'handedness', ['right', 'left'], 'right');
    var pointCount = Math.ceil(turns * segmentsPerTurn) + 1;
    if (pointCount > 512) {
      throw new Error('CLAY_IR_FIELD_INVALID: coil 中心线 ' + pointCount + ' 点超过上限 512');
    }
    return {
      kind: 'coil',
      radius: radius,
      wireRadius: wireRadius,
      turns: turns,
      pitch: pitch,
      segmentsPerTurn: segmentsPerTurn,
      radialSegments: radialSegments,
      cap: cap,
      capSegments: capSegments,
      handedness: handedness,
      transform: buildTransform(props),
      material: buildMaterial(props),
    };
  }

  function hexToRgb(hex) {
    return [1, 3, 5].map(function (offset) {
      return parseInt(hex.slice(offset, offset + 2), 16);
    });
  }

  function rgbToHex(rgb) {
    return '#' + rgb.map(function (channel) {
      return ('0' + Math.max(0, Math.min(255, Math.round(channel))).toString(16)).slice(-2);
    }).join('');
  }

  function shade(color, amount) {
    var base = readHex(color, 'shade.color');
    var value = readNumber(amount, 'shade.amount');
    if (Math.abs(value) > 1) {
      throw new Error('CLAY_IR_COLOR_INVALID: shade.amount 必须在 [-1, 1] 内');
    }
    var from = hexToRgb(base);
    var to = hexToRgb(value >= 0 ? WHITE : DEEP);
    var weight = Math.abs(value);
    return rgbToHex(from.map(function (channel, index) {
      return channel + (to[index] - channel) * weight;
    }));
  }

  function palette(color) {
    var primary = normalizeColor(color === undefined ? primaryColor : color, primaryColor);
    return {
      primary: primary,
      secondary: shade(primary, -0.14),
      accent: shade(primary, 0.2),
      paper: semantic.paper,
      ink: semantic.ink,
      light: semantic.light,
      dark: semantic.dark,
      rubber: semantic.rubber,
      glow: semantic.glow,
    };
  }

  function clayH(type, props) {
    if (typeof type !== 'function') {
      throw new Error('CLAY_JSX_TAG_FORBIDDEN: JSX 标签必须是 Clay Kit 组件');
    }
    var nextProps = {};
    if (props) {
      for (var key in props) {
        if (Object.prototype.hasOwnProperty.call(props, key)) {
          nextProps[key] = props[key];
        }
      }
    }
    var extra = Array.prototype.slice.call(arguments, 2);
    if (extra.length > 0) {
      nextProps.children = extra;
    }
    return type(nextProps);
  }

  function clayFrag(props) {
    return flattenChildren(props && props.children, []);
  }

  var kit = {
    Group: Group,
    Box: Box,
    Cyl: Cyl,
    Sphere: Sphere,
    Lathe: Lathe,
    Torus: Torus,
    Circle: Circle,
    Plate: Plate,
    Wedge: Wedge,
    Capsule: Capsule,
    Tube: Tube,
    Cable: Cable,
    Strap: Strap,
    Frame: Frame,
    Coil: Coil,
    Fragment: clayFrag,
    shade: shade,
    palette: palette,
  };

  globalScope.__clayKitVersion = 'clay-kit/3';
  globalScope.__clayKit = kit;
  globalScope.__clayH = clayH;
  globalScope.__clayFrag = clayFrag;
  globalScope.palette = palette;
  globalScope.shade = shade;
  globalScope.require = function require(id) {
    if (id === '@guiwei/clay-kit') {
      return kit;
    }
    throw new Error('CLAY_IMPORT_FORBIDDEN: 禁止 require(' + id + ')');
  };
})();
