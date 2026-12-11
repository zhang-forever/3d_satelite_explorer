# 第二轮优化规格：流畅度、准确性与分析功能

> 基线提交：`5c275a0`（`feat: overhaul 3D globe rendering, orbital algorithms, and analysis UX`）。
> 本文是可直接执行的工程规格。每个工作包（WP）都写明了目标、涉及文件、实现方案和验收标准，可以单独领取。

---

## 1. 目标与范围

### 1.1 目标

1. **高倍速播放流畅**：60× 和 600× 下卫星平滑连续运动，没有周期性停顿或跳变。
2. **主线程减负**：稳定播放时，每秒一次的轨道更新不再触发 `ExplorerShell` 重渲染，也不再在 React 渲染路径里跑 16k 次循环。
3. **准确性**：过境预测能区分是否肉眼可见；地影改为锥形本影加半影，消除晨昏交界附近的明暗闪烁。
4. **可用性**：完善时间轴（日期输入、步进、倒放），支持链接分享状态、自定义 TLE/OMM 导入，扩展筛选维度。
5. **可维护性**：拆分超过 1000 行的组件文件。

### 1.2 不在本轮范围

- 按国家筛选。OMM 数据里没有国家字段，需要另接 SATCAT，留到以后。
- 惯性系（ECI）相机模式。
- 自动发布、定时更新数据或部署流程变更。
- 更换渲染引擎（Cesium 等）或引入 React Three Fiber。

### 1.3 当前已确认的问题（作为基线）

| 编号 | 现象 | 证据 |
|---|---|---|
| B1 | 60× 和 600× 下卫星"走 0.25 秒、停 0.75 秒、再跳一下" | `src/components/GlobeObjects.ts` 的 `extrapolationSeconds()` 把每帧外推封顶在 15 秒模拟时间，但 Worker 每秒只算一次（`ExplorerShell.tsx` 中 `setInterval(..., 1000)`），一次对应 60 秒或 600 秒模拟时间 |
| B2 | 每秒一次 `ExplorerShell` 全量重渲染 | `usePropagationWorker` 用 `setWorkerObjects` 把 16k 对象数组放进 React state；`ExplorerShell` 的 `loadedObjects`、`propagated` 各循环 16k 次；`GlobeScene` 的 `objects` prop 每秒变一次，触发 16k 实例写入 |
| B3 | 悬停拾取每 45 ms 在 CPU 上投影全部对象 | `src/components/globe/globePicking.ts` 的 `pickNearestVisibleObject()` |
| B4 | 地影为圆柱模型，没有半影 | `src/lib/orbit-elements.ts` 的 `isInEarthShadow()` |
| B5 | 时间轴只能 ±24 小时，超出后被静默截断；不能输入日期，不能倒放 | `src/components/ExplorerTimeline.tsx`，`SPEEDS = [0, 1, 10, 60, 600]` |
| B6 | 三个文件过大 | `GlobeScene.tsx` 1234 行，`GlobeObjects.ts` 1219 行，`ExplorerShell.tsx` 1004 行（36 个 state） |
| B7 | 本地 `public/data/gp/active.json` 只有约 68 条记录，服务端在上游不可用时会静默回退到这份数据 | `public/data/` 被 `.gitignore` 忽略，是本地生成物；`celestrakCache.ts` 的 bundled 回退会读它 |

---

## 2. 约定

### 2.1 通用工程约定

- 环境：Node 22.12+ 或 24.x，Windows PowerShell 5.1 也能执行全部命令。
- 每个 WP 完成后都必须通过：`npm run typecheck`、`npm run lint`、`npm test`。涉及构建产物、Worker 或着色器的 WP 还要通过 `npm run build`。
- 测试放在 `project/tests/`，用 Vitest。新增功能都要有单元测试或组件测试；原有测试只能在被测行为确实改变时才能改，改动要在提交说明里写清原因。
- 新增的界面文字必须同时加到 `src/lib/i18n.ts` 的 `zh` 和 `en` 两个语言里。`project/tests/i18n.test.ts` 会检查两边的键是否一致。
- 不要引入新的运行时依赖。确实需要时，先在 WP 报告里说明理由，等维护者确认。
- 公共导出接口（`@/lib/orbit` 的导出、`GlobeSceneHandle`）只能新增，不能删除或改签名。确实需要改动的，要在同一 WP 内更新所有调用方和测试。
- 提交用 Conventional Commits 格式，一个 WP 对应一个或几个提交。**未经维护者确认，不要 push。**
- `npm run build` 会改写 `next-env.d.ts`。如果改动只是构建生成的，用 `git checkout -- next-env.d.ts` 还原。
- 临时文件放在 `output/`（已被忽略）或系统临时目录，不要放进仓库。

### 2.2 坐标与单位约定（沿用现有代码）

- 场景坐标是地固系：`scene = (ecf.x, ecf.z, -ecf.y) / EARTH_RADIUS_KM`，单位是地球半径。
- `sceneVel` 是地固系速度，已经扣除地球自转（`eciVelocityToEcf`），单位是**地球半径/模拟秒**。
- `timeScale` 表示每真实秒对应多少模拟秒。暂停时为 0，倒放时为负数（WP6 引入）。

### 2.3 性能预算（在 WP0 基线上验收）

使用 1440×900 视口、完整加载 `active` 分组（约 1 万对象）或 `VERIFY_GP_FIXTURE` 提供的等量夹具：

| 指标 | 要求 |
|---|---|
| 1× 稳定播放时的 `p95FrameMs` | 不劣于 WP0 基线，目标 ≤ 20 ms |
| 10 秒窗口内主线程 Long Task（> 50 ms）次数 | 0（不含首次加载） |
| 60× 和 600× 下选中对象每帧屏幕位移 | 最大值不超过中位数的 3 倍（即没有跳变） |
| 稳定 1× 播放时每秒 `ExplorerShell` 提交次数 | ≤ 1，且不包含 16k 规模的循环 |

---

## 3. 工作包

### 执行顺序与并行划分

```mermaid
flowchart LR
  WP0["WP0 基线测量"] --> WP11["WP11 拆分大文件"]
  WP11 --> WP1["WP1 高倍速插值"]
  WP1 --> WP2["WP2 去掉每秒重渲染"]
  WP2 --> WP3["WP3 GPU 拾取"]
  WP2 --> WP45["WP4 可目视过境 + WP5 锥形地影"]
  WP2 --> WP67["WP6 时间轴 + WP7 URL 状态"]
  WP2 --> WP89["WP8 TLE 导入 + WP9 筛选扩展"]
  WP2 --> WP10["WP10 夜面灯光（可选）"]
  WP0 --> WP12["WP12 快照数据核查"]
```

- **WP0 → WP11 → WP1 → WP2 必须串行**：它们都会大改 `GlobeScene`、`ExplorerShell` 和传播管线。
- WP2 合入后，WP3、WP4+WP5、WP6+WP7、WP8+WP9、WP10 可以并行。每组只改自己负责的文件；需要改共享文件（`ExplorerShell` 拆出的 hook、`i18n.ts`）时，只追加不重排，合并时按顺序解决冲突。
- WP12 只做数据和文档核查，任何时候都可以做。

---

### WP0：建立基线测量

**目标**：在改动之前拿到真实浏览器里的帧率和截图，作为后续性能 WP 的对照。

**涉及文件**
- `project/scripts/runtime/smoke-check.cjs`
- `project/scripts/runtime/browser-check.cjs`（如需新增辅助函数）
- `project/tests/browser-check.test.ts`

**实现方案**
1. 给 `smoke-check.cjs` 增加以下指标：
   - `longTasks`：用 `PerformanceObserver({ type: "longtask", buffered: true })` 统计 10 秒稳定窗口内超过 50 ms 的任务数量和最大时长。浏览器不支持时输出 `null`，不算失败。
   - `motionJitter60x` 和 `motionJitter600x`：通过页面上的倍速下拉框切到 60× 和 600×，每种稳定 3 秒后，用 `requestAnimationFrame` 采样 180 帧画布像素变化或选中对象的屏幕坐标，输出每帧位移的中位数、p95 和最大值。选中对象可通过搜索框搜 `ISS` 或夹具里的第一个对象获得。屏幕坐标可以从 `.sat-popup` 或 `.sat-hover` 的 `transform` 读取，或者由页面暴露一个只在测试环境启用的只读调试钩子（`window.__ORBITAL_FIELD_DEBUG__`，仅在 `process.env.NODE_ENV !== "production"` 或 `?debug=1` 时挂载）。
2. 指标结构的解析和阈值判定写成纯函数，放在 `browser-check.cjs` 里，并在 `browser-check.test.ts` 中加单元测试。
3. 按 `project/docs/release-check.md` 的方式运行：先 `npm run build`，再用 `PORT=3123 npm run start:standalone` 启动，然后运行 `npm run verify:runtime` 和 `npm run verify:smoke`。
4. 输出写到 `output/playwright/baseline-<日期>.json` 和截图（目录已被忽略）。

**验收**
- `verify:runtime` 和 `verify:smoke` 都返回 0。
- WP 报告里附上基线数值（`medianFrameMs`、`p95FrameMs`、`longTasks`、两个倍速下的抖动指标）和截图路径。
- 报告里要明确确认：60× 下的抖动指标能体现出 B1 的问题（最大位移明显大于中位数）。如果确认不了，说明测量方法有问题，要先修正测量。

---

### WP11：拆分大文件（只改结构，不改行为）

**目标**：`src/components/` 下没有超过 700 行的文件，并为后续 WP 减少合并冲突。

**涉及文件**
- `src/components/GlobeObjects.ts` 拆为：
  - `src/components/globe/models/`：8 个程序化航天器模型，每类一个文件，加一个 `index.ts` 导出 `createSatelliteModels`、`disposeSatelliteModels`、`resolveModelKey`、`MODEL_ATTITUDE`、`MODEL_VIEW_DISTANCE`
  - `src/components/globe/instancing.ts`：`createGroup`、`ensureCapacity`、`applyMotionShader`、`seedIdentityMatrices`、几何工厂
  - `src/components/globe/glowLayer.ts`：`createGlowLayer`、`ensureGlowCapacity`、着色器源码
  - `src/components/globe/colors.ts`：`colorFor`、`ALTITUDE_REGIME_COLORS`、`SHADOW_MODE_COLORS`、`SELECTED_COLOR`、`SHADOW_DIM`
  - `GlobeObjects.ts` 保留为兼容层，只重新导出以上模块，让现有 import 和测试不用改。
- `src/components/ExplorerShell.tsx` 拆出：
  - `src/hooks/usePlaybackClock.ts`：`sceneTime`、`isPlaying`、`speedIndex`、休眠钳位、`goLive`、`isLive`
  - `src/hooks/useRendezvousScan.ts`：扫描 Worker 生命周期、进度、门控、`rescan`
  - `src/hooks/useExplorerFilters.ts`：`query`、`classFilter`、`showDebris`、高度区间及其持久化
  - `src/hooks/useObserverLocation.ts`：观测点经纬度、定位、最低仰角
  - `src/hooks/useExplorerShortcuts.ts`：全局快捷键
- `src/components/GlobeScene.tsx`：把场景初始化（renderer、camera、controls、resize、上下文丢失恢复）移到 `src/components/globe/globeRuntime.ts`，把指针事件处理移到 `src/components/globe/globePointer.ts`。

**实现方案**
- 纯搬移和抽取，不改算法、默认值、事件顺序和 DOM 结构。
- hook 的返回值用对象形式，字段名和原来的局部变量名保持一致，减少调用方的改动。

**验收**
- `npm run typecheck`、`npm run lint`、`npm test`、`npm run build` 全部通过，**原有测试一行都不改**。如果因为 mock 路径必须调整，只能改 `vi.mock` 的路径，不能改断言。
- `src/components/` 下每个文件 ≤ 700 行。可用以下命令检查：`Get-ChildItem src/components -Recurse -File | % { "{0} {1}" -f (Get-Content $_.FullName).Count, $_.Name }`
- 重跑 WP0 的冒烟检查，各项指标和基线差异在 ±10% 以内。

---

### WP1：高倍速下的平滑运动（Hermite 插值加前瞻计算）

**目标**：解决 B1。任何倍速下，卫星、光晕点、选中环、悬停卡片和追踪相机都沿弧线连续运动。

**涉及文件**
- `src/hooks/usePropagationWorker.ts`
- `src/lib/propagationWorker.ts`、`src/lib/explorer-types.ts`
- 新增 `src/lib/motion.ts`（CPU 端插值，纯函数）
- `src/components/globe/instancing.ts`、`src/components/globe/glowLayer.ts`（WP11 拆出的文件）
- `src/components/GlobeScene.tsx`、`src/components/globe/globeFollowCamera.ts`、`src/components/globe/globePicking.ts`
- `project/tests/motion.test.ts`（新增）以及受影响的现有测试

**实现方案**

1. **前瞻计算**
   - 播放时（`timeScale !== 0`），主线程每次请求计算的时刻改为 `atMs = sceneTime + lookaheadMs`，其中 `lookaheadMs = tickIntervalMs × timeScale`。暂停时 `lookaheadMs = 0`。
   - `tickIntervalMs`：`|timeScale| ≥ 600` 时为 500，其余为 1000。播放时钟的 `setInterval` 周期同步改成这个值。
   - 每次结果都带上 `atMs`，主线程保留最近两次结果 A（`tA`）和 B（`tB`），每个对象都存位置和 `sceneVel`。

2. **不连续跳变时重置**
   - 拖动时间轴、跳到 TCA、点"实时"、切换倍速、记录集版本变化时，请求里带 `reset: true`，并且 `lookaheadMs = 0`。结果回来后令 A = B，不在跳变两侧之间插值。
   - 记录集版本（`version`）不一致的两次结果，索引不对应，永远不能互相插值。

3. **插值公式**（三次 Hermite，CPU 和 GPU 必须一致）

   设 `h = (tB − tA) / 1000`（模拟秒），渲染时刻为 `tR`，`s = (tR − tA) / (tB − tA)`：

   ```
   p(s) = (2s³ − 3s² + 1)·pA + (s³ − 2s² + s)·h·vA + (−2s³ + 3s²)·pB + (s³ − s²)·h·vB
   ```

   - 渲染时刻：`tR = 最近一次时钟跳动时的 sceneTime + (performance.now() − 那次跳动的 performance.now()) × timeScale`。
   - 0 ≤ s ≤ 1 时直接用上式。
   - s > 1（B 迟到）时，取 `p(1) + vB × Δ`，Δ 用现有 `extrapolationSeconds()` 规则封顶。
   - s < 0（只有倒放时可能出现）时，对称处理：用 A 点和 vA 向后外推。
   - 只有一次结果（A = B）时，退化为现有的线性外推。
   - `src/lib/motion.ts` 导出 `hermitePosition(out, pA, vA, pB, vB, s, h)` 和 `motionParameter(tR, tA, tB)`。拾取（`pickPosition`）、选中环、卡片定位、追踪相机全部改用这两个函数，不能各自写一份。

4. **GPU 实现**
   - 实例网格和光晕点各增加 `aPosB`、`aVelB`（以及 `aPosA`、`aVelA`，也可以复用 `instanceMatrix` 的平移分量作为 `pA`），都用 `DynamicDrawUsage`。
   - 增加 uniform：`uS`、`uSpan`（即 h）、`uOverrun`（s > 1 时的外推秒数）。
   - 着色器里的公式和 `hermitePosition` 逐项一致。旧的 `aVelocity`、`uDt` 逻辑删除或只保留作 A = B 时的退化分支。
   - 扩容时沿用上一轮的规则：创建新的 `BufferGeometry`，并 `dispose()` 旧的，避免显存泄漏。

5. **界面数值不能超前**
   - 因为有前瞻，B 结果比 `sceneTime` 超前。右侧选中面板里的经纬度、高度、速度改为在主线程按 `sceneTime` 单独计算选中对象（`propagateWithSatrec`，每秒只算 1 个对象），不要直接读 B 的值。
   - 高度筛选可以继续用 B 的高度，误差可以接受。

**验收**
- 单元测试（`motion.test.ts`）：
  - 匀速直线运动下，`hermitePosition` 在 s ∈ {0, 0.25, 0.5, 1} 时与精确解的误差 < 1e-12。
  - 用 ISS 的 OMM，在 h = 150 s 和 h = 600 s 时，s = 0.5 处的插值位置与 SGP4 直接计算的位置相差分别 < 0.1 km 和 < 5 km（换算成地球半径后比较）。
  - `reset: true` 或版本变化后，A = B，不跨两侧插值。
  - s > 1 时的外推受 `extrapolationSeconds` 封顶约束。
- 组件测试：选中面板显示的是 `sceneTime` 时刻的数值，不是前瞻结果。
- 重跑 WP0 冒烟检查：`motionJitter60x` 和 `motionJitter600x` 的最大位移 ≤ 中位数 × 3；1× 下的 `p95FrameMs` 不劣于基线。
- 原有的拾取、追踪、选中环测试全部通过（可按新的插值接口调整 mock 数据，不能删掉断言）。

---

### WP2：去掉每秒一次的 React 全量重渲染

**目标**：解决 B2。传播结果直接进入 Three.js 缓冲区；React 只订阅少量必要数据。

**涉及文件**
- 新增 `src/lib/sceneStore.ts`：外部数据仓库，提供 `subscribe`、`getVersion`、`getSnapshot`，以及选中对象、计数等查询函数
- `src/hooks/usePropagationWorker.ts`、`src/lib/propagationWorker.ts`、`src/lib/explorer-types.ts`
- `src/components/ExplorerShell.tsx` 及 WP11 拆出的 hook
- `src/components/GlobeScene.tsx`
- `project/tests/explorer.test.tsx`、`project/tests/pass-visibility.test.tsx`、`project/tests/snapshot-explorer.test.tsx`、`project/tests/globe.test.tsx`

**实现方案**

1. **双缓冲加 Transferable**
   - Worker 维护两套 `PropagationBuffers`，发送时把整套 `ArrayBuffer` 放进 `postMessage` 的 transfer 列表，避免复制。
   - 主线程用完后发 `{ type: "recycle", buffers }` 把缓冲区还给 Worker。
   - Worker 没有空闲缓冲区时跳过这一次计算（并记一次计数），不要临时新分配。

2. **数据仓库**
   - `usePropagationWorker` 不再 `setWorkerObjects`。它把结果写进 `sceneStore`，按 WP1 的规则维护 A 和 B，然后递增版本号并通知订阅者。
   - `GlobeScene` 新增 `store` prop。在 effect 里订阅，收到通知后直接从 typed array 写 GPU 缓冲区，这条路径不触发 React 渲染。
   - 为了平滑过渡，`objects` prop 在本 WP 内可以暂时保留（标记为 deprecated）用于测试兼容，但真实运行路径不能依赖它。

3. **可见性掩码**
   - 筛选条件（类型、碎片开关、高度区间、搜索词，以及 WP9 的新维度）在 typed array 上跑一个紧凑循环，生成 `visibleMask: Uint8Array`。这个循环只在筛选条件变化或新结果到达时运行，不在 React 渲染函数里。
   - 搜索词匹配使用 `setRecords` 时预先算好的小写字符串数组 `searchKeys[i]`。
   - `GlobeScene` 按掩码压缩实例：实例数等于可见数，`slot → recordIndex` 用 `Int32Array` 映射。拾取和选中都通过这个映射找回记录。

4. **React 只订阅小数据**（`useSyncExternalStore` 加 selector）
   - 顶栏的可见数和总数：数值没变就不重渲染。
   - 选中对象的遥测数据：WP1 已改为主线程单对象计算，每秒更新一次，只影响右侧面板。
   - 关注列表：只在关注列表抽屉打开时订阅。
   - 搜索结果：只在搜索词非空时计算，最多 40 条。
   - 选中对象被筛掉时，自动回退到第一个可见对象。这个行为保持不变（`explorer.test.tsx` 里已有对应测试）。

**验收**
- 新增组件测试：用 mock Worker 连续投递 10 次结果，断言 `CatalogPanel`、`AnalysisPanel`、`ExplorerTopBar` 的渲染计数（用 `vi.fn` 包装或 React Profiler 的 `onRender`）没有随结果次数增长。数值确实变化的计数器除外。
- 新增 Worker 测试：transfer 之后 Worker 端的缓冲区被分离（`byteLength === 0`）；收到 recycle 后可以复用；没有空闲缓冲区时跳过计算而不是新分配。
- `explorer.test.tsx`、`pass-visibility.test.tsx`、`snapshot-explorer.test.tsx` 中的行为断言（选中回退、卸载后对象消失、Worker 失败后重试、过境只在可见时计算等）全部保留并通过。mock 方式可以按新接口调整。
- 冒烟检查：1× 稳定播放 10 秒内 `longTasks` 为 0（不含首次加载），`p95FrameMs` 比 WP1 之后更好或持平。

---

### WP3：GPU 拾取

**目标**：解决 B3。悬停和点击的拾取开销与对象数量无关，结果与屏幕上看到的完全一致（包括插值后的位置和地球遮挡）。

**涉及文件**
- 新增 `src/components/globe/gpuPicking.ts`
- `src/components/globe/globePicking.ts`（保留 CPU 实现作为回退）
- `src/components/globe/glowLayer.ts`、`src/components/GlobeScene.tsx`
- `project/tests/globe-picking.test.ts`

**实现方案**
1. 新建一个只用于拾取的场景：
   - 地球球体只写深度（`colorWrite: false`），用来遮挡背面的对象。
   - 一层拾取点云：和光晕层共用位置、速度和插值属性，片元着色器输出编码后的 ID：`id = slot + 1`，用 24 位编码进 RGB，0 表示空。
2. 拾取时用 `camera.setViewOffset` 只渲染指针周围 `(2r+1)×(2r+1)` 像素的区域（悬停 r = 14，点击 r = 18），渲染到 `WebGLRenderTarget`，再用 `readRenderTargetPixels` 读回。
3. 在读回的窗口里，选离窗口中心最近的非零像素。距离相同时取深度更近的。解码出 slot 后，通过 WP2 的映射找回记录。
4. 悬停最多每 45 ms 拾取一次，相机拖动时不拾取（沿用现有规则）。
5. 回退：WebGL 不可用、`readRenderTargetPixels` 抛错、或测试环境（jsdom）里，自动回退到现有的 CPU 实现 `pickNearestVisibleObject`，行为不变。
6. 拾取用的 render target、材质和几何体在卸载和 WebGL 上下文恢复时都要正确释放或重建。

**验收**
- 单元测试：ID 编码和解码可以往返（0、1、65535、16777214）；给定一个人为构造的像素窗口，"选最近非零像素"的结果正确，距离相同时按深度取舍正确。
- 单元测试：GPU 路径抛错时会回退到 CPU 路径，并且返回结果一致。
- 冒烟检查：在 16k 级数据下连续移动指针 5 秒，`longTasks` 为 0。

---

### WP4：过境预测区分肉眼可见

**目标**：区分"可以肉眼看到"和"只有无线电可见"的过境，并加一个天空图。

**涉及文件**
- `src/lib/orbit-elements.ts`：新增 `sunElevationDeg(observer, date)`
- `src/lib/passes.ts`：扩展 `PassWindow`
- `src/components/ExplorerAnalysis.tsx`；新增 `src/components/PassSkyPlot.tsx`
- `src/lib/i18n.ts`
- `project/tests/passes.test.ts`、新增 `project/tests/pass-sky-plot.test.tsx`

**实现方案**
1. `sunElevationDeg`：把 `sunDirectionEci` 转到观测点的地平坐标系，复用 `satellite.js` 的 `ecfToLookAngles`（太阳距离用 1 AU = 149,597,870.7 km），返回太阳高度角。
2. 在 `PassWindow` 上新增字段（全部可选，保持向后兼容）：
   - `visible: boolean`
   - `visibleStartAt`、`visibleEndAt`（可以为 null）
   - `visibleDurationSec`
   - `sunElevationAtPeakDeg`
3. 判定规则：在过境的升起到落下区间内，每 10 秒采样一次。某个采样点算"可见"，需要同时满足：观测点太阳高度角 < −6°（民用暮光以后），**并且**卫星被太阳照亮（使用 WP5 的 `shadowFactor > 0.5`；如果 WP5 还没合入，就用现有的 `isInEarthShadow`）。连续可见的采样点合成可见区间，`visible` 表示是否存在可见区间。
4. 界面：
   - 过境列表每一行显示"可目视"标签。
   - 增加"只看可目视过境"开关，状态持久化到 localStorage。
   - 点击某次过境，展开一个 SVG 极坐标天空图：圆心是天顶，外圈是地平线，北方朝上。图上画出这次过境每 10 秒一个点的方位角/仰角轨迹，可见段和不可见段用不同颜色，并标出升起、最高点、落下。

**验收**
- `sunElevationDeg`：格林尼治（0°N, 0°E）在 2026-06-21T12:00Z 时约为 66.5°（与 90° − |纬度 − 赤纬| 的近似一致），误差 ±1°；同一地点 2026-06-21T00:00Z 时 < −40°。
- 构造三类过境测试：白天过境 → `visible = false`；深夜而且卫星处于地影 → `visible = false`；暮光期间而且卫星被照亮 → `visible = true`，并且可见区间落在升起和落下之间。
- 天空图组件测试：方位角 0°、90°、180°、270°（仰角 0°）分别画在上、右、下、左边缘；仰角 90° 画在圆心。
- 两种语言下的文字齐全。

---

### WP5：锥形地影加半影

**目标**：解决 B4，把明暗开关改成 0 到 1 的连续光照系数。

**涉及文件**
- `src/lib/orbit-elements.ts`：新增 `shadowFactor(positionEciKm, sunDirection)`
- `src/lib/orbit-propagate.ts`：`PropagationBuffers` 新增 `light: Uint8Array`（0–255）
- `src/lib/propagationWorker.ts`、`src/hooks/usePropagationWorker.ts`、`src/lib/explorer-types.ts`
- 着色或颜色相关的 globe 模块，`src/components/globe/globeOverlays.ts`（轨道线渐变）
- `project/tests/orbit-elements.test.ts`

**实现方案**
1. 采用标准的圆锥地影模型：
   - 太阳半径 696,000 km，地球半径 6378.137 km，日地距离 1 AU（太阳方向向量乘以 1 AU 得到太阳位置）。
   - 用卫星看到的太阳视半径、地球视半径和两者的角距离，计算被遮挡的太阳圆盘面积比例。返回值 1 表示全照，0 表示本影，中间值是半影。
   - 函数注释里要写明公式来源，可以参考 Montenbruck & Gill 的《Satellite Orbits》第 3.4 节。
2. `PROPAGATION_SHADOW` 标志位保留，取值改为 `light < 128`，保证兼容现有调用方。
3. 渲染：
   - 实例颜色乘以 `mix(SHADOW_DIM, 1, light)`。
   - 地影着色模式下，用 `light` 在日照色和地影色之间渐变。
   - 轨道线的逐点颜色也按 `light` 渐变。为此 `sampleOrbitTrack` 的采样点要增加 `light?: number` 字段。

**验收**
- 卫星位于日下点上空 400 km 时 `shadowFactor = 1`；位于反日点上空 400 km 时为 0。
- 沿一条穿过晨昏线的 LEO 轨道每秒采样，`shadowFactor` 单调变化（误差 1e-9 以内），并且至少有一个采样点落在 (0, 1) 区间内，证明半影存在。
- 原有 `isInEarthShadow` 的测试仍然通过，或者为同一场景给出一致的布尔结论（本影内为 true，全照为 false）。

---

### WP6：时间轴增强

**目标**：解决 B5。

**涉及文件**
- `src/components/ExplorerTimeline.tsx`
- `src/hooks/usePlaybackClock.ts`（WP11 拆出）
- `src/lib/explorer-constants.ts`、`src/lib/i18n.ts`
- `src/app/styles/stage.css`
- `project/tests/explorer.test.tsx`、`project/tests/pass-visibility.test.tsx`；新增 `project/tests/timeline.test.tsx`

**实现方案**
1. 倍速档位改为 `SPEEDS = [-600, -60, -10, -1, 0, 1, 10, 60, 600]`，新增常量 `DEFAULT_SPEED_INDEX`，指向 1×。代码里所有写死的 `speedIndex === 1`、`setSpeedIndex(1)`、`useState(1)` 都改用这个常量。键盘 `+` 和 `-` 仍然按相邻档位切换。下拉框把负数档显示成 `◀ 10×` 这样的格式。
2. 增加步进按钮：−1天、−1小时、−10分、−1分、+1分、+10分、+1小时、+1天。点击后暂停播放并按 WP1 的规则发出 `reset`。
3. 增加日期时间输入：`<input type="datetime-local">`，按浏览器本地时区显示和解析，旁边标出当前时区缩写和 UTC 时间。
4. 拖动条改为以"锚点时刻"为中心 ±24 小时。超出这个范围时，拖动条在松手后以当前时刻为新锚点重新居中，不能静默截断。偏移量用文字显示，例如 `+3天 4小时`。
5. 新增精度提示：`sceneTime` 与已加载记录中位数历元的差距超过 14 天时，在时间轴上显示提示文字"轨道外推误差可能较大"。
6. 倒放时，WP1 的前瞻量为负，插值公式不变（s 的定义已经覆盖）。`isLive` 只在 1× 正向播放时才可能为 true。

**验收**
- 组件测试：步进按钮会暂停播放，并让 `sceneTime` 改变准确的量；`datetime-local` 输入能正确换算到 UTC（需要测试设定时区下的换算）；拖动超出 ±24 小时后能重新居中，不会截断；倒放时 `sceneTime` 递减。
- `pass-visibility.test.tsx` 中依赖 `+` 键和倍速档位的断言，按新的档位索引调整后仍然通过，测试意图不变。
- 精度提示在超过 14 天时出现，回到 14 天以内后消失。

---

### WP7：通过 URL 分享当前状态

**目标**：复制链接，别人打开后看到同一颗卫星、同一时刻、同样的着色和筛选。

**涉及文件**
- 新增 `src/hooks/useUrlState.ts`
- `src/components/ExplorerShell.tsx`、`src/components/ExplorerTools.tsx`
- `src/lib/i18n.ts`
- 新增 `project/tests/url-state.test.tsx`

**实现方案**
1. 参数定义（全部可选，无效值直接忽略）：
   - `sat`：NORAD 号
   - `t`：ISO 8601 时刻，只在非实时状态下写入
   - `speed`：倍速值（不是档位索引）
   - `color`：着色模式
   - `groups`：逗号分隔的分组 id
   - `class`、`alt`：类型筛选和高度区间，`alt` 格式为 `min-max`
   - `obs`：观测点，格式 `lat,lon`
2. 只在客户端挂载后读取一次 URL，避免 SSR 水合不一致。
   - 读到的分组会触发加载。
   - `sat` 在对应记录加载出来之后才设为选中，并调用 `focus`。
   - URL 参数优先于 localStorage 里保存的偏好，但**不覆盖写回** localStorage。
3. 状态变化后，用 `history.replaceState` 写回 URL，防抖 500 ms，不新增历史记录。
4. 工具抽屉里加一个"复制分享链接"按钮，用 `navigator.clipboard.writeText` 复制。不支持剪贴板时，弹出一个选中状态的只读输入框让用户手动复制。

**验收**
- 测试：给定一组参数打开页面，选中对象、时刻、着色、筛选、观测点都和参数一致；修改状态后防抖写回的 URL 正确；无效参数（例如 `t=abc`、`color=foo`）被忽略，页面不报错。
- 测试：实时状态下 URL 里没有 `t` 参数。
- 测试：URL 参数不会写回 localStorage。

---

### WP8：导入自定义 TLE/OMM

**目标**：用户可以粘贴还没进入 CelesTrak 分组的轨道根数，导入后和其他对象一样显示和分析。

**涉及文件**
- 新增 `src/lib/tle.ts`：`parseTleText`、`tleToOmm`、校验和检查
- `src/lib/catalogs.ts`、`src/lib/dataAccess.ts`：新增虚拟分组 `custom`
- `src/hooks/useCatalogLoader.ts`：`custom` 分组从 localStorage 加载，不发网络请求
- `src/components/ExplorerPanels.tsx`（或新建 `CustomImportPanel.tsx`）、`src/lib/i18n.ts`
- 新增 `project/tests/tle.test.ts`、`project/tests/custom-import.test.tsx`

**实现方案**
1. 支持三种输入：
   - 两行 TLE
   - 三行 TLE（第 0 行是名称）
   - OMM JSON（单个对象或数组）
   - 一次最多导入 200 条，localStorage 里总共最多存 200 条。
2. `tleToOmm`：
   - 解析第 1 行和第 2 行的固定列：历元的年份和年积日、一阶和二阶平均运动导数、BSTAR（含隐含小数点和指数）、倾角、升交点赤经、偏心率（隐含小数点）、近地点幅角、平近点角、平均运动、圈数。
   - 校验两行的模 10 校验和，以及两行里的 NORAD 号是否一致。
   - 两位年份：57–99 表示 19xx，00–56 表示 20xx。
   - 输出一个 `OmmRecord`。没有名称时用 `CUSTOM <NORAD>`。
3. OMM JSON 用 `celestrakCache.ts` 里同样的规则校验（可以把 `isOmmRecord` 移到共享模块）。
4. `custom` 分组：
   - 颜色 `#e879f9`，默认加载，排在 `AVAILABLE_CATALOGS` 的**第一位**。这样和其他分组 NORAD 号重复时，用户导入的版本优先。
   - 快照模式下同样可用。
   - 分组面板里可以逐条删除，也可以一次清空。
5. 每条导入失败的行都要报告行号和原因，不能静默丢弃。

**验收**
- 用一条真实的 ISS TLE 测试：`tleToOmm` 转出的记录经 `createSatrec` 传播到历元后 1 小时，与 `satellite.js` 的 `twoline2satrec` 直接传播的位置相差 < 1 m。
- 校验和错误、两行 NORAD 号不一致、列宽错误时，都能报告明确的错误原因。
- 组件测试：导入后对象出现在场景里、可以搜索和选中；刷新（重新挂载）后仍然存在；删除后消失；超过 200 条时有提示，多余的条目不会保存。

---

### WP9：扩展筛选维度

**目标**：可以按轨道类型、太阳同步轨道、倾角范围和发射年份筛选。

**涉及文件**
- `src/lib/orbit-elements.ts`：新增 `isSunSynchronous(record)`、`launchYear(record)`
- `src/lib/explorer-types.ts`：`RecordMeta` 增加静态字段
- `src/hooks/useExplorerFilters.ts`、`src/components/ExplorerPanels.tsx`（`FilterPanel`）
- WP2 的可见性掩码计算
- `src/lib/explorer-constants.ts`（持久化键）、`src/lib/i18n.ts`
- `project/tests/orbit-elements.test.ts`；新增 `project/tests/filters.test.tsx`

**实现方案**
1. `RecordMeta` 新增四个字段，在 `setRecords` 时一次算好，后续不再重复计算：
   - `regime`：LEO、MEO、GEO 或 HEO
   - `inclinationDeg`
   - `isSso`
   - `launchYear`：从 `OBJECT_ID` 的 `YYYY-NNNA` 格式解析，解析不了时为 null
2. 太阳同步轨道判定：
   - 半长轴 `a`（km）由平均运动算出。
   - 所需倾角 `i_sso = acos(−(a / 12352)^3.5)`。
   - 实际倾角与 `i_sso` 相差不超过 1°，并且远地点高度 < 6000 km，才算太阳同步轨道。
3. 筛选面板新增：
   - 轨道类型多选（LEO、MEO、GEO、HEO），默认全选
   - 只看太阳同步轨道开关
   - 倾角范围 0–180°
   - 发射年份范围（下拉框选项从已加载数据里动态取最小年和最大年）
   - 一个"重置筛选"按钮
4. 所有新筛选条件都持久化，并加入 WP7 的 URL 参数（参数名分别为 `regime`、`sso`、`inc`、`year`）。

**验收**
- 单元测试：典型的 Sentinel-2 类轨道（约 786 km、倾角 98.5°）判定为太阳同步轨道；ISS（约 420 km、倾角 51.6°）不是；GEO 不是。`launchYear("1998-067A")` 返回 1998，空值或格式错误返回 null。
- 组件测试：每个筛选维度都能正确减少可见对象；筛选掉选中对象时，选中会按现有规则回退。
- 冒烟检查：调整筛选时 `longTasks` 为 0（掩码计算不能阻塞主线程超过 50 ms）。

---

### WP10：夜面城市灯光（可选）

**目标**：夜面显示城市灯光，并沿晨昏线渐变。

**前置条件**：需要一张公有领域的夜光贴图（NASA Black Marble 2016，2048×1024 JPEG，体积 ≤ 1.5 MB），放在 `public/textures/earth_night_2048.jpg`。**如果执行环境无法下载这个资源，跳过本 WP 并在报告中说明**，不要用替代资源，也不要程序生成。

**涉及文件**
- `src/components/globe/globeEnvironment.ts`
- `public/textures/earth_night_2048.jpg`（新增资源）
- `README.md`：在 Data & Attribution 部分补充出处
- `project/tests/globe.test.tsx`

**实现方案**
1. 地球材质仍然用 `MeshPhongMaterial`，原有的 `map`、`normalMap`、`specularMap` 都保留（现有测试依赖这一点）。用 `onBeforeCompile` 注入两个 uniform：`uNightMap` 和 `uSunDir`。
2. 在片元着色器里，按 `smoothstep(0.1, −0.15, dot(worldNormal, uSunDir))` 的权重叠加夜光颜色。白天一侧权重为 0，原有的冷色自发光改为只在夜光贴图加载完成之前生效。
3. 夜光贴图纳入 `textures` 数组，统一释放。`uSunDir` 和大气层使用同一个太阳方向。

**验收**
- `globe.test.tsx`：地球材质仍然有 `map`、`normalMap`、`specularMap`；夜光贴图在卸载时被释放。
- 冒烟截图里，夜面能看到城市灯光，白天一侧看不到，晨昏线附近有平滑过渡。截图路径写进报告。
- README 写明贴图来源和许可。

---

### WP12：快照数据核查

**目标**：解决 B7，确认回退数据可信，并且用户知道自己看到的是不是完整数据。

**涉及文件**
- `project/scripts/data/update-static-data.mjs`（只在确实有缺陷时修改）
- `src/lib/celestrakCache.ts`、`src/components/ExplorerPanels.tsx`（`StatusPanel`）
- `project/docs/static-mirror.md`、`project/docs/deployment.md`
- `project/tests/static-data.test.ts`、`project/tests/cache.test.ts`

**实现方案**
1. 查清本地 `public/data/gp/active.json` 只有约 68 条记录的原因：是 bootstrap 时的来源本身不完整，还是脚本有截断逻辑。结论写进报告。
2. 服务端回退到内置快照时，响应里已经带有 `source: "bundled"` 和错误信息。确认状态面板会显示"当前为内置快照，共 N 条"。如果没有显示，就补上，同时补测试。
3. 在文档里写明：`public/data/` 不进入版本库；每次部署前应运行 `npm run data:update -- --groups active,stations`，并检查各分组的记录数量。

**验收**
- 报告里写明 68 条的原因。如果是脚本缺陷，修复后补测试。
- 组件测试：使用内置快照时，状态面板显示快照提示和记录数量。
- 文档更新完成。

---

## 4. 总体验收

全部 WP 完成后（WP10 可以按前置条件跳过），由一次单独的验收来确认：

1. `npm run typecheck`、`npm run lint`、`npm test`（连续运行两次，两次都要通过）、`npm run build` 全部返回 0。
2. 按 `project/docs/release-check.md` 启动 standalone 服务后，`npm run verify:runtime` 和 `npm run verify:smoke` 都返回 0，并且满足第 2.3 节的性能预算。报告中给出与 WP0 基线的对照表。
3. 手动检查以下流程（每项附截图）：
   - 600× 播放时轨道连续平滑。
   - 跳到 TCA 后双轨对比显示正确。
   - 某次过境标为可目视，并且天空图能展开。
   - 粘贴一条 TLE 后，对象出现并能被选中。
   - 打开带 `sat`、`t`、`color` 参数的分享链接，状态还原正确。
4. `src/components/` 下没有超过 700 行的文件。
5. 提交历史里每个 WP 都有对应的提交，提交说明中写明行为变化和测试调整的原因。未经维护者确认，不要 push。
