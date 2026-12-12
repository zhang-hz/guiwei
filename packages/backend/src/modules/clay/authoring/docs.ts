/**
 * `clay.docs.read` 的版本化内置文档源。
 *
 * 职责：提供语言契约、15 类组件 API、Clay 风格/失败模式与工具/阶段文档；文档版本与
 * Kit/IR 版本一起冻结，变更需提升 `CLAY_DOCS_VERSION` 与 Prompt 版本并更新回归。
 *
 * 边界：只返回文档文本，不返回 canonical 源码、完整配方、模板或 cue；不读网络/数据库。
 * 依赖方向：只依赖 `@guiwei/shared` 的版本常量。
 *
 * 权威设计：`docs/architecture/implementation/clay-model-generator-design.md` §2/§4/§9。
 */
import { CLAY_IR_VERSION, CLAY_KIT_VERSION } from '@guiwei/shared';

/** 文档版本（随 Run 冻结；进入检查点）。 */
export const CLAY_DOCS_VERSION = 'clay-docs/8';

/** 文档段键。 */
export const CLAY_DOC_SECTION_KEYS = ['language', 'components', 'style', 'tools'] as const;

/** 文档段键类型。 */
export type ClayDocSectionKey = (typeof CLAY_DOC_SECTION_KEYS)[number];

/** 文档段。 */
export interface ClayDocSection {
  /** 段键。 */
  readonly key: ClayDocSectionKey;
  /** 标题。 */
  readonly title: string;
  /** 正文。 */
  readonly body: string;
}

/** 内置文档段（顺序即返回顺序）。 */
export const CLAY_DOC_SECTIONS: readonly ClayDocSection[] = Object.freeze([
  {
    key: 'language',
    title: '受限 Clay TSX 语言与坐标契约',
    body: [
      '唯一 import 来源：@guiwei/clay-kit；`export default function recipe(props: RecipeProps)` 返回一个 <Group> 根。',
      '骨架（只示意结构，不是完整配方）：',
      '  const [w, h, d] = props.size;',
      '  const body = <Box size={[w * 0.82, h * 0.7, d * 0.9]} color={shade(props.color, -0.08)} />;',
      '  return <Group>{body}</Group>;',
      '允许：const/局部变量、数组/对象、数组 .map()、算术/三元/&&/||、解构、Math.sin/cos/min/max/round/abs/PI、props.color/size/seed。',
      '禁止：其它 import、小写 JSX（<mesh>/<group>）、文本子节点、three/顶点/三角形、Math.random/Date/performance/setTimeout/fetch/网络/文件/DOM、new/class/this/async/await/Promise/hooks/状态/副作用、修改 props。',
      '颜色只能来自 props.color、shade() 或 palette()；禁止颜色字面量（#RRGGBB/hsl 一律拒绝）。',
      '单位 cm、Y-up、+Z 为正面；编译期把整体包围盒归一到底部中心（minY=0、XZ 居中），底边放在 y≈0。',
      '所有尺寸从 props.size 按比例派生；绝对 cm 只用于倒角半径、薄片厚度等硬件尺寸。主体三轴尽量贴合目标；编译门禁会逐轴检查偏差并给出 issue，门禁不是造型目标，也不能当作比例目标。',
      '平放/直立由三轴比例派生：最短轴不超过最长轴 0.25 且 Y 最小时，Y 是厚度，识别结构优先放 +Y 顶面；Y 为高度时，识别结构放 +Z 正面或 +X 侧面。',
    ].join('\n'),
  },
  {
    key: 'components',
    title: '15 类基础形状、参数与比例建议',
    body: [
      '形状选择（先看一级轮廓，再定参数；以下是比较线索，不是限制）：口大底小或上宽下窄的容器（花盆、水桶、量杯、灯罩）可比较 Cyl 的 radiusTop 与 Lathe/Tube；方形/长方形棱台可比较 Cyl 的 segments=3/4/6 配 radiusTop，用 rotation/scale 调整长宽比；门挡、坡道、楔子可比较 Wedge；宽刃/刀身可比较 Wedge 斜面与 Plate 轮廓；细颈瓶、花瓶、杯可先画 Lathe 剖面；圆环、圈足、口沿可比较 Torus/Tube；线/绳/软管与圆提手可比较 Cable，扁带可比较 Strap，闭合框可比较 Frame，盘绕线可比较 Coil。Box 适合直棱柱、矩形底板与方盒外壳；低分段 Cyl 是有意的棱柱/棱台表达。',
      'Group({children, position?, rotation?, rotationDeg?, scale?})：变换容器；局部矩阵 = T·R·S；position 相对父节点。不产生几何，是唯一允许嵌套子节点的节点。',
      'Box({size:[w,h,d], radius?, chamfer?, smoothness?, color})：平表面/倒角圆角盒；外廓严格等于 size，锚点几何中心；radius 默认 0.6 并按最短边/2.2 钳制，radius 与 chamfer 互斥。比例建议：主体宽 0.8–0.95w、高 0.6–0.9h、深 0.8–0.95d。常见错误：整件只有一个 Box、圆角过大吃掉细节。',
      'Cyl({radius, radiusTop?, height, segments?, color})：圆柱/圆台，轴=局部 Y，锚点几何中心；radiusTop=0 得圆锥。比例建议：圆形瓶罐半径 0.35–0.5×min(w,d)、高 0.6–0.95h、segments 16–32；棱柱/棱台可用 segments 3/4/6 配 radiusTop。常见错误：把回转体做成方盒；把本该圆的罐子做成 4 段。',
      'Sphere({radius, widthSegments?, heightSegments?, scale?, thetaStart?, thetaLength?, color})：球/椭球，锚点球心；椭球用 scale，不新增节点。比例建议：圆头/灯罩半径 0.1–0.3×min(w,d)，压扁时 scale 单轴 0.5–0.8。常见错误：整件一个大球、球体互穿。',
      'Lathe({points:[[radius,y],...], segments?, color})：轮廓绕局部 Y 回转；points 的 y 即几何 y、不自动居中；首尾 radius=0 才封闭。典型用途：花瓶、杯子、灯罩、锅等绕轴容器。比例建议：容器剖面 4–10 点、segments 16–32、壁厚 ≥0.2cm。常见错误：不封口看到内壁、点序反向。',
      'Torus({radius, tube, radialSegments?, tubularSegments?, arc?, color, rotation?})：圆环位于局部 XY 平面，孔轴=局部 Z；水平放置用 rotation=[Math.PI/2,0,0]。比例建议：提手半径 0.2–0.35×主体宽、tube 0.04–0.08×主体宽、arc=π 做半环。常见错误：整环平放像托盘、提手与主体断开。',
      'Circle({radius, segments?, innerRadius?, color})：单面圆片/圆环，法线 +Z；只用于镜片、表盘、贴花与正面记号，不能当主体或背板。比例建议：镜片半径 0.25–0.4×镜头筒半径。常见错误：悬空圆片、法线背对相机。',
      'Plate({points:[...], holes?, thickness?, color})：轮廓位于局部 XY 平面，厚度沿 Z 居中；外轮廓 3–64 个 [x,y] 点、简单闭合，孔洞 0–8 个且不得相交/嵌套。比例建议：薄板 thickness 从目标面尺度派生、轮廓贴合目标面。常见错误：轮廓自交、孔洞越界、点列重复首点。',
      'Wedge({size:[width,depth], height?, frontHeight?, color})：楔形/斜面块；底面在局部 XZ 平面居中，-Z 为高侧、+Z 为低侧。典型用途：门挡、坡道、三角支撑、斧刃/刀背斜面；宽刃可同时比较 Wedge 与 Plate 轮廓。比例建议：斜面高差 0.2–0.5×height。常见错误：把高侧朝向正面导致识别结构被挡。',
      'Capsule({radius, length, radialSegments?, capSegments?, color})：胶囊体，轴=局部 Y，中心在原点。比例建议：圆头杆件半径 0.03–0.12×最长轴，圆柱段 ≥2×半径。常见错误：整件太粗像药丸。',
      'Tube({outerRadius, innerRadius, height, segments?, color})：空心管，轴=局部 Y，中心在原点，壁厚=外半径−内半径。典型用途：管件、套筒、圈足与开口容器壁。比例建议：壁厚 ≥0.2cm，开口容器内径 ≥0.5×外径。常见错误：壁厚为零或内径大于外径。',
      'Cable({points:[[x,y,z],...], radius, cap?, radialSegments?, capSegments?, color})：折线中心线 + 圆截面管；points 2–32 个三维点、连续且无重复点、无零长度段，radius >0；cap 默认 flat（可选 round/none），radialSegments 3–24 默认 12，capSegments 2–8 默认 4（仅 round 使用）。典型用途：数据线、充电线、软管、圆提手、灯杆。常见错误：用独立 Torus 整环代替连续线身、端头与线身断开、点列重复。',
      'Strap({points:[[x,y,z],...], width, thickness, up?, cap?, color})：折线中心线 + 矩形截面带；points 2–32 个、连续且无重复点，width 与 thickness >0，up 是宽度方向参考、默认 [0,1,0]，cap 默认 flat（可选 none）；变窄与扭转由路径与 up 决定。典型用途：包带、表带、腰带、扁提手。常见错误：用 Box 逐段拼接、带宽与带厚比例失调、up 与路径切线平行、转角处带面翻转。',
      'Frame({width, height, cornerRadius, rimWidth, depth, cornerSegments?, color})：局部 XY 平面的圆角矩形闭合框，沿 Z 居中；width/height/depth >0，cornerRadius 0–min(width,height)/2，rimWidth >0 且 <min(width,height)/2，cornerSegments 2–16 默认 6；内外轮廓等点数，必须形成真实开口。典型用途：眼镜框、包口、矩形提手环。圆环仍用 Torus。常见错误：做成实心板、内轮廓非正、框边过宽堵住开口。',
      'Coil({radius, wireRadius, turns, pitch, segmentsPerTurn?, radialSegments?, cap?, capSegments?, handedness?, color})：沿 Y 轴的螺旋中心线 + 圆管截面；radius/wireRadius/pitch >0，turns >0 且 ≤20，segmentsPerTurn 4–64 默认 16，radialSegments 3–24 默认 12，cap 默认 flat（可选 round/none；端帽算法与 Cable 相同），capSegments 2–8 默认 4，handedness 默认 right；中心线总点数 ≤512，Y 居中、总高 turns×pitch。典型用途：盘绕线缆、弹簧、软管。常见错误：用多个独立 Torus 堆叠假装螺旋、圈距不均、总点数超限、端部悬空。',
      'shade(color, amount)：唯一调色；amount>0 向暖白 #fffaf0 混合，<0 向暖深 #2a2118 混合，不换色相。档位：+0.45~0.55 高光；+0.14~0.2 亮部/盖；+0.04~0.1 微亮；-0.05~0.12 微暗；-0.14~0.2 深部；-0.32 最暗。',
      'palette(color?)：{primary, secondary, accent, paper, ink, light, dark, rubber, glow}；primary=物品色；语义色（paper/ink/rubber/glow 等）单件最多 2 个。',
      '组合示例（片段）：`const rim = <Torus radius={w*0.42} tube={0.35} color={shade(props.color, 0.16)} rotation={[Math.PI/2,0,0]} />;` 只示意参数写法，不提供完整物品配方。',
    ].join('\n'),
  },
  {
    key: 'style',
    title: 'Clay 风格、失败模式与自检',
    body: [
      '材质统一 clay：roughness 0.86、metalness 0；无贴图、无透明。只有功能发光件（车灯/指示灯）可用 emissive: palette.glow，emissiveIntensity 0.25–0.4、roughness 0.4。',
      '真实编译硬上限：source ≤48KB、部件 ≤48、节点 ≤160、三角面 ≤80k；超出由编译拒绝。质量上在硬上限内留出余量，优先保证识别与结构，不靠堆件数或压数字通过。',
      '明度至少 3 档（主体/亮部/深部）；相邻接触件要有可辨的明暗差；低饱和颜色可小幅调整 shade 拉开层次；目标主色主导主要可见面，语义色克制使用。',
      '识别特征要改变轮廓或形成明确分件，并有明暗差；大小按物体自身尺度判断，不设统一厘米阈值或全局最小比例；只靠位置区分不算特征。',
      '部件必须互插或接触，间隙按物体尺度判断、不写死厘米数；薄片应埋入主体；禁止悬空、零厚度背板。',
      '曲面上的标签不用外凸平板（会像贴纸）：用略大于贴附面的环带，或把薄片埋入主体。平放件的记号放 +Y 顶面，并在 +Z 边缘留缺口或分层。',
      '常见失败模式（命中任意一条就重写，不要修补）：1) 实心盒子：只有 1 个 Box，或最大件几乎占满包围盒且无轮廓变化；2) 贴纸：记号是外凸薄片或浮在表面外；3) 通体同色：颜色过少或相邻接触件没有可辨明暗差；4) 默认比例：所有件按同一比例等比缩放；5) 缺开口：容器/盒/桶没有内腔或盖缝；6) 缺关键件：提手、镜头、轮子、鞋带、把手开口缺失或太小；7) 悬空或互穿：有明显间隙或过度互穿；8) 装饰化：为对称加一排无功能小方块；9) 形状词错：回转体做方盒、扁平物做立方体；10) 倾倒：底面离地或包围盒超差。',
      '提交前自检：a) 编译 stats 在硬上限内且无异常波动；b) 源码每个轴的总体尺寸可追溯到 props.size；用 compile 返回的 geometry_check 自检 bbox/min_y/grounded，但不要声称验证过图片或颜色；c) 写清 shade 档位且 ≥3 档；d) 遮住颜色只看轮廓能认出物品；e) 正面记号在 +Z 或 +Y 顶面，+X 与 +Z 两面都有识别特征；f) 配件接触且薄片埋入；g) 逐条对照失败模式。',
      '禁止文字/贴图/随机/时间；数量变化只能用 props.seed 做确定性变化；失败时按 issue 的 code/path 精确修改，禁止降低画质、切换模板或伪造成功。',
    ].join('\n'),
  },
  {
    key: 'tools',
    title: '四工具、六阶段与收敛',
    body: [
      '作者工具只有 4 个，全部串行：clay.docs.read、clay.source.read、clay.compile、clay.source.submit；系统渲染阶段使用内部 render，不声明给模型。',
      'clay.docs.read({section})：按需读取版本化文档的 section/component；核心 API 速查已内嵌在 system prompt。',
      'clay.source.read()：读取当前完整 Source 与 sourceHash；提交前必须先读取，空工作区返回空串与空串哈希。',
      'clay.compile({source?, sourceHash?, size?, seed?, color?})：校验并编译；返回 ok/stage/issues/issueCount/irHash/stats/versions/geometry_check；大 IR 走 artifact。必须显式传 size:[w,h,d] 与 color:"<目标主色>"；省略时端口按 20cm 与米白默认值编译。geometry_check 给出 target_size/actual_bbox/min_y/grounded/floating_clusters/warnings，只警告不阻断。',
      'clay.source.submit({source, expectedSourceHash})：完整替换工作 Source；hash 不匹配即失败并要求重新读取；不做补丁。',
      '阶段固定 authoring → validating → compiling → rendering → reviewing → drafting，不可跳过、不可重排；评价不可用标记检查未完成，不绕过、不确认使用。',
      '收敛：每次修改对应一个具体缺陷（失败模式或 issue code）；保留已经正确的结构，无实质变化就提交当前最佳版本，不做整体重写。',
      '预算：最多 4 轮自动修正（评价不通过触发下一轮创作才计）、≤1000 次模型调用、≤1800 秒执行墙钟；超限终止并清理工作数据。',
      '评价九维：签名特征、核心参数、结构、姿态、比例、视图一致、风格、可读性、显式要求；每维只列 correct/wrong（wrong 带 severity/evidence），你不要自评分；服务端按 wrong 的严重度与权重计算唯一总分和决定，critical 一票否决。通过后写候选 revision；写入不等于确认使用或发布。',
    ].join('\n'),
  },
]);

/** 文档读取结果。 */
export interface ClayDocsOutput {
  /** 文档版本。 */
  readonly docsVersion: string;
  /** Kit 版本。 */
  readonly kitVersion: string;
  /** IR 版本。 */
  readonly irVersion: number;
  /** 文档段。 */
  readonly sections: readonly ClayDocSection[];
}

/**
 * 读取版本化文档段。
 *
 * @param section 段键或 `all`。
 * @returns 文档版本与选定段（顺序固定）；未知段由工具 schema 拒绝。
 */
export function readClayDocs(section: ClayDocSectionKey | 'all'): ClayDocsOutput {
  const sections =
    section === 'all'
      ? CLAY_DOC_SECTIONS
      : CLAY_DOC_SECTIONS.filter((item) => item.key === section);
  return {
    docsVersion: CLAY_DOCS_VERSION,
    kitVersion: CLAY_KIT_VERSION,
    irVersion: CLAY_IR_VERSION,
    sections,
  };
}
