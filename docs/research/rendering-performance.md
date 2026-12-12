# 3D 渲染路径与性能边界

本文回答当前 3D 渲染如何保持画质、静态合批验证了什么、性能验收在哪里执行，以及 WebGPU 与外部几何压缩为什么只是外部选项。它位于渲染层研究，向上承接[模型渲染](../architecture/backend/model-rendering.md)的质量不变量，向下给出可复核的验证结论。相邻文档：[性能观测](./performance-observability.md)、[3D 与 PWA 平台能力](./3d-and-pwa.md)、[模型格式](../architecture/backend/model-format.md)。

## 1. 当前渲染路径

```text
Clay Scene IR v2
  → @guiwei/clay-render：几何构建 + 材质 + 实例变换 + 灯光/相机预设
  → three.js WebGLRenderer（WebGL 2）
  → 客户端柜体画布或后台渲染服务
```

- 几何由 IR 参数直接构造；Plate 的轮廓三角化、Wedge 的斜面、Capsule 与 Tube 的壳体、Cable/Coil 的圆管与 Strap 的带面都在共享包内用纯 TypeScript 完成，不依赖外部几何库、WASM 解码器或浏览器扩展能力。
- 客户端与后台渲染共用同一实现；不存在按端复制的第二套几何或观感。
- 当前不引入 WASM、独立几何引擎、GLB/外部网格或 Draco/meshopt 解码；这些属于外部资产管线，见 §6。

## 2. 画质基线

3D 的标准画质是硬约束，不随性能压力静默下调：

- **原生 2x 分辨率**：DPR 上限 2，不通过降采样换帧率；
- **MSAA 开启**；
- **实时阴影开启**：方向光阴影烘焙一次后复用，不在每帧重算阴影贴图；
- **环境光与接触阴影**：`Environment frames={1}`、`ContactShadows frames={1}`，生成一次后复用；
- **按需渲染**：`frameloop="demand"`，空闲不持续绘制；交互期间短暂切到连续绘制，结束后回到按需；
- **不削减几何/材质细节**：性能优化不得以关闭抗锯齿、关闭阴影、降低 DPR 或删减几何换取。

这些不变量由 `ops test --profile e2e` 中的性能检查验证：DPR、MSAA、阴影、draw call 与页面错误均被断言，任一不合格即失败。

## 3. 静态合批（验证结论）

柜体场景中，静态柜体、关闭状态的收纳盒与物品按原始材质参数分桶合批。合批只改变提交批次，不改变几何、材质、DPR、MSAA 或阴影：

- 颜色写入顶点色；粗糙度、金属度、贴图、双面/平滑等材质参数沿用原值；
- 透明材质不参与合批，保持原有透明排序；
- 门、抽屉、盖子等有动画的组不合并，保持动画层次；
- 交互点击仍由原对象或父组处理，合批不改变点击区域。

次卧衣柜、19 件物品场景的对照结果：

| 指标 | 未合批（对照） | 按材质分桶合批 |
|------|----------------|----------------|
| Mesh（可见） | 151 | 约 36 |
| Draw call | 157 | 30 |
| 三角面 | 约 7.7 万 | 约 7.7 万 |
| 分辨率 / MSAA / 阴影 | 2x / 开启 / 开启 | 2x / 开启 / 开启 |

合批减少的是 draw call 与材质切换，不是分辨率、抗锯齿、阴影或几何细节。透明对象、动画组与需要独立交互的对象保持原状。

## 4. 验收边界

开发与 CI 环境可能使用 SwiftShader 软件渲染器或隔离 WebKit headless，二者不能代表真实 GPU 的帧时间。性能检查的处理方式：

- **硬件渲染器**：3D 拖动平均帧 < 20ms、p95 < 33ms 作为硬门禁；
- **软件渲染器**：明确输出 SKIP，不伪造硬件帧率；但仍强制检查 DPR 2x、MSAA、实时阴影、draw call ≤ 35 与无页面错误；
- **所有环境**：检查首屏 3D 就绪时间、保存按钮不遮挡可视化编辑器、导航 DOM 提交时间等结构性问题。

当前 draw call 预算是 ≤ 35；场景对照中的 30 是当前基线的参考值，不是新的放宽阈值。真实 iPhone/iPad/PC GPU 的帧时间必须在目标设备上复测；软件渲染的帧时间不能作为降低画质的理由。

## 5. WebKit 的 powerPreference 陷阱

iOS Safari 下，WebGL `powerPreference: "high-performance"` 与抗锯齿组合曾触发 WebKit 严重降速（[WebKit Bug 276959](https://bugs.webkit.org/show_bug.cgi?id=276959)）。当前共享场景因此使用 `powerPreference: "default"`，保留 MSAA 与 2x DPR，不降低分辨率或抗锯齿。

## 6. 外部选项：WebGPU 与几何压缩（当前不采用）

### 6.1 WebGPU

- 当前渲染后端是 three.js WebGLRenderer（WebGL 2），未启用 WebGPU。
- R3F 支持通过 `gl` factory 注入 WebGPURenderer，但当前场景不是可替换的单点：Drei 的 `ContactShadows` 使用 WebGLRenderTarget；`Environment`/PMREM、阴影与拾取路径依赖 WebGL 实现；主场景材质需要 NodeMaterial/TSL 迁移。
- 因此 WebGPU 只能作为第二渲染后端逐步迁移，并保留 WebGL fallback；在真实设备验证前不能直接切换，也不能以“WebGPU 不可用”为理由降低标准画质。

### 6.2 GLB、Draco、meshopt 与 KTX2

以下能力属于外部网格资产管线，当前模型链不采用。**当前模型不引入 WASM/几何引擎**，也不加载外部网格资产：

| 能力 | 外部用途 | 当前边界 |
|---|---|---|
| GLB/glTF | 外部扫描或建模产物的传输格式 | 模型内容只有 Clay TSX → IR v2，不接受 GLB |
| Draco | 几何压缩，需要 WASM 解码器 | 不引入 WASM，不加载外部几何 |
| meshopt | 顶点/索引压缩，移动端解码快 | 不用于当前运行时几何 |
| KTX2/BasisU | GPU 压缩纹理 | 当前模型不依赖贴图纹理 |
| USDZ/Quick Look | iOS AR 预览 | 不提供 AR 入口 |

当前几何由 IR 参数在运行时确定性地构建；压缩外部网格不会减少 IR 解析、几何构建与五视图渲染的成本，也不会改变内容身份。需要外部资产时，应作为独立方案重新评估，而不是在 Clay 管线中混入第二种模型格式。

## 7. 边界与相关文档

- 渲染格式与实例参数：[模型格式](../architecture/backend/model-format.md)、[模型渲染](../architecture/backend/model-rendering.md)
- 质量门与五视图：[模型评价](../architecture/backend/model-evaluation.md)
- 测试入口与 profile：[CI 测试体系](../architecture/operations/ci-test-strategy.md)
- 性能计数器与生产观测：[performance-observability.md](./performance-observability.md)
- iOS/PWA 平台能力与外部模型管线：[3d-and-pwa.md](./3d-and-pwa.md)
