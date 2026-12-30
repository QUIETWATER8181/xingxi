# 星汐 · NOCTILUCA v2（Blender 资产管线重建）

> 重建日期：2026-12-30  
> 工作目录：`C:\杂七杂八的素材\星汐\noctiluca-v2`  
> 旧版目录保持只读、未改动：`C:\杂七杂八的素材\星汐`、`C:\Users\tiann\Downloads\noctiluca-studio`、`C:\Users\tiann\Downloads\xingxi-repo`

## 1. 怎么打开

直接双击：

```text
C:\杂七杂八的素材\星汐\noctiluca-v2\启动星汐-v2.cmd
```

或直接打开 [dist/index.html](dist/index.html)。这是**单文件 HTML**（约 8.66 MB），GLB、音频、CSS、JS 全部内嵌，`file://` 离线可玩，不发起任何外部 HTTP 请求。

GitHub 仓库根目录的 `index.html` 是 Pages 入口，内容与 `dist/index.html` 相同；本地开发与测试仍以 `dist/index.html` 为准。

## 2. 这次重建做了什么

- 五处星迹地标全部改为 Blender 建模并导出 GLB：
  - 初醒之门（弧线、叶脉、顶星、灯笼）
  - 萤梦树（树干、根、枝、发光叶脉）
  - 风铃原（七根拱枝、21 组垂丝水晶、中央星音水晶）
  - 眠星仪（四重浑天环、刻度、行星、护卫星碑）
  - 回声花园（十二朵莲花、花茎/叶/花瓣/花心、回声水晶）
- 额外把月汀的新月、石座与月环也做成了 GLB（不是五处星迹之一，但属于主视觉地标）。
- 岛屿地形改为 Blender 生成的 GLB 网格，带 UV、岩石 baseColor 贴图和法线贴图；旧程序化地形网格隐藏。
- 动态部分保留在 Three.js：天空穹顶、镜海 Reflector/涟漪、恒星、极光、薄雾、星莲、光鲤、浮灯、落花、萤火、风铃摆动、浑天环旋转、花瓣开合、星碑与石台。
- 加入 SCAR 式自适应分辨率：`scale` 联动主渲染像素比、画布缓冲和反射 RT，F2 诊断浮层显示 `scale` / 目标帧时 / 有效 DPR。
- 保留旧版的单文件离线、后台音频暂停、指针锁定、移动端触控、星图、终章、留影模式等行为。

## 3. 目录结构

```text
noctiluca-v2/
├─ src/
│  ├─ main.js                 # 渲染、交互、SCAR、GLB 加载入口
│  ├─ world.js                # 世界总装：环境 + GLB 地形/地标
│  ├─ v2landmarks.js          # GLB 节点动画 + 光晕/粒子动态层
│  ├─ environment.js          # 天空/水面/地形高度图/粒子（旧版复用）
│  ├─ landmarks.js            # 旧版程序化地标（保留作 GLB 加载失败兜底）
│  ├─ props.js / terrain.js / audio.js / world.js
│  └─ index.template.html
├─ blender/
│  ├─ build_noctiluca_assets.py   # 一键建模 + 贴图 + 导出 GLB
│  ├─ noctiluca_landmarks.blend   # Blender 工程
│  ├─ assets/
│  │  ├─ noctiluca_landmarks.glb  # 约 1.59 MB
│  │  └─ noctiluca_terrain.glb    # 约 2.35 MB
│  └─ textures/                   # 生成的 512² baseColor / normal PNG
├─ dist/index.html            # 最终单文件成品
├─ previews/                  # 最终截图
├─ verification/              # 最终回归测试日志
├─ tools/                     # 构建与 Playwright 回归脚本
├─ 启动星汐-v2.cmd
└─ README.md
```

## 4. 重新生成 Blender 资产

```powershell
Set-Location 'C:\杂七杂八的素材\星汐\noctiluca-v2'
& 'C:\工具\Blender-5.2.3\blender.exe' --background --python 'blender\build_noctiluca_assets.py'
```

脚本会：

1. 用 numpy 生成可平铺的树皮/岩石 baseColor 与法线贴图；
2. 用 bpy 生成全部地标与 192×192 地形的网格、UV、Principled BSDF 材质；
3. 保存 `blender/noctiluca_landmarks.blend`；
4. 导出 `blender/assets/noctiluca_landmarks.glb` 与 `noctiluca_terrain.glb`。

> **glTF 材质说明**：glTF 2.0 不会保留 Blender 的 Noise / ColorRamp / Bump 等任意程序化节点。脚本在 Blender 里用 Principled BSDF + Image Texture + Normal Map 表达同样的深靛蓝树皮/岩石效果，把程序化噪声烘焙成 PNG 后随 GLB 内嵌。GLB 中仍可看到 `KHR_materials_clearcoat`、`KHR_materials_transmission`、`KHR_materials_emissive_strength`、`KHR_materials_ior` 等扩展；运行时为了帧率关闭了 transmission/clearcoat，水晶靠自发光与高光表现。

## 5. 重新构建

```powershell
Set-Location 'C:\杂七杂八的素材\星汐\noctiluca-v2'
& '.\tools\build.ps1'
```

构建脚本会把两个 GLB 以 base64 写进 `window.__NOCTILUCA_ASSETS__`，再把 JS/CSS/音频内联进 `dist/index.html`。因此**改完 GLB 后必须重新构建**，成品才会更新。

## 6. 测试与证据

测试通过 CDP 连接无头 Chrome（`127.0.0.1:9333`，`--mute-audio`）。最终构建的日志在 `verification/`：

| 测试 | 结果 | 日志 |
| --- | --- | --- |
| v2 资产/SCAR 专项 | 全部通过（19 项） | [v2-assets.log](verification/v2-assets.log) |
| 桌面流程 | 23/23 | [flow.log](verification/flow.log) |
| 192 视角扫测 | 192/192，0 黑屏 | [sweep.log](verification/sweep.log) |
| 移动端 | 12/12 | [mobile.log](verification/mobile.log) |
| 高 DPI 视口 | 全部通过 | [dpr.log](verification/dpr.log) |
| 五条真实行走路线 | 5/5 | [routes.log](verification/routes.log) |
| 离线零外部请求 | 通过 | [offline.log](verification/offline.log) |
| 俯仰/移动对齐 | 0.00° | [pitch.log](verification/pitch.log) |
| 足下星环 | 通过 | [footring.log](verification/footring.log) |
| 后台音频/性能 | 通过 | [upgrade.log](verification/upgrade.log) |

关键数据：

- 地标 GLB 解析出 **421 个节点**；地形 GLB **37,249 个顶点**。
- GLB 地形高度与碰撞函数 `heightAt` 的抽样最大误差约 **2.4e-6 m**（601 个采样点）。
- SCAR `scale=0.7` 时：主渲染像素比 `1.0 → 0.7`，画布缓冲 `1418×746 → 992×522`，反射 RT `1280×576 → 896×403`。
- 无头环境、DPR 1.5 下 `verify-upgrade` 最终一次实测约 **229 fps**（同一环境旧版约 50.6 fps；无头 GPU/调度波动较大，仅作相对参考，不等于真实 RTX 5060 笔记本的稳定帧率）。

复跑全部测试：

```powershell
node tools/test-v2-assets.mjs
node tools/test-flow.mjs
node tools/test-sweep.mjs
node tools/test-mobile.mjs
node tools/test-dpr-viewport.mjs
node tools/test-routes.mjs
node tools/test-offline.mjs
node tools/test-pitch-align.mjs
node tools/verify-foot-ring.mjs
node tools/verify-upgrade.mjs
```

（测试前需启动带 `--remote-debugging-port=9333 --mute-audio` 的无头 Chrome；测试完只关闭该调试端口的 Chrome。）

## 7. 调试开关

- `?scar=0`：关闭 SCAR 自适应分辨率（固定 `scale=1.0`）。
- `?bloom=0` / `?grade=0` / `?fog=0` / `?refl=0` / `?reflrate=N`：沿用旧版消融开关。
- `F2`：诊断浮层，新增 `SCAR: scale ... 目标 ... 有效 DPR ...`。
- `window.__NOCTILUCA__.getState()`：包含 `assets`、`scale`、`effectiveDpr`、`scarTargetMs`、`scarSteps`。
- `window.__NOCTILUCA__.setScale(s)` / `setAutoScale(on)`：调试用强制缩放。

## 8. 与交接文档的差异 / 需要知道的事

1. **`make_tube` 不存在**：`render_poster.py` 里实际是 `tube_arrays`、`add_tube_obj`；本工程在 `build_noctiluca_assets.py` 中重新实现了同类的 Catmull-Rom 渐变管生成。
2. **`render_poster.py` 实际 2841 行**，不是交接文档写的“1280+ 行”。
3. **GLB 不能直接携带 Noise/ColorRamp/Bump 节点**：已改为烘焙贴图 + Principled BSDF，详见第 4 节。
4. **运行时关闭 transmission/clearcoat**：GLB 保留数据，但 Three.js 的透射通道会额外渲染全场景；关闭后无头 DPR 1.5 帧率从约 42 fps 提升到 130–229 fps。真实设备如更看重水晶透射质感，可在 `src/v2landmarks.js` 的材质遍历里恢复。
5. **碰撞**：仍以 `heightAt(x,z)` 为行走真源；GLB 地形由同一函数生成，已用 601 个采样点验证高度一致（最大误差 2.4e-6 m）。没有引入 `three-mesh-bvh`/Raycaster 障碍物碰撞——当前场景没有需要阻挡玩家的独立障碍体。
6. **GitHub / Pages**：v2 已更新到 `main`，线上入口为 https://quietwater8181.github.io/xingxi/ ；旧线上版本保留为标签 `v1-archive`，可随时回滚。
7. **没有改旧版**：`C:\杂七杂八的素材\星汐\index.html`、`noctiluca-studio`、`xingxi-repo` 均未改动。

## 9. 截图

预览图在 `previews/`：

- [v2-title.png](previews/v2-title.png) — 标题页/初醒之门
- [v2-arch.png](previews/v2-arch.png) — 初醒之门
- [v2-heart.png](previews/v2-heart.png) — 月汀新月
- [v2-tree.png](previews/v2-tree.png) — 萤梦树
- [v2-chimes.png](previews/v2-chimes.png) — 风铃原
- [v2-orrery.png](previews/v2-orrery.png) — 眠星仪
- [v2-garden.png](previews/v2-garden.png) — 回声花园
