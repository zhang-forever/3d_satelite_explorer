# 避碰方案回放 / Maneuver replay

在轨道分析中打开避碰回放，下载合成示例作为模板。文件在浏览器内解析。每次只读取一份 UTF-8 JSON，最大 5 MiB。导入失败时保留上一次有效结果。

Open maneuver replay in orbit analysis and download the synthetic template. The browser reads a local UTF-8 JSON file up to 5 MiB. A failed import preserves the previous plan.

```json
{
  "source": "Synthetic linear test",
  "synthetic": true,
  "frame": "RTN",
  "epochUtc": "2026-01-01T00:00:00Z",
  "primary": "DEMO A",
  "threat": "DEMO B",
  "samples": [
    {"t":0,"beforeKm":[0,0,0],"afterKm":[0,0,0],"threatKm":[-0.06,-1.2,-0.6]},
    {"t":60,"beforeKm":[0,0,0],"afterKm":[0,0,0],"threatKm":[-0.06,-0.96,-0.48]},
    {"t":600,"beforeKm":[0,0,0],"afterKm":[0.864,0,0],"threatKm":[-0.06,1.2,0.6]}
  ],
  "commands": [{"t":60,"deltaVMps":[1.6,0,0]}],
  "fuelKg": {"before":0,"after":0.35,"source":"Synthetic illustrative totals"}
}
```

| 字段 / Field | 约定 / Contract |
|---|---|
| `source`, `primary`, `threat`, `frame` | 来源、主星、威胁目标、共用坐标系。非空文本，每项不超过 160 字符。Supply a source, object names and one shared frame. No coordinate transformation is applied. |
| `synthetic` | 合成数据必须为 `true`。Use a JSON boolean to identify synthetic input. |
| `epochUtc`, `t` | 起点为 UTC，末尾带 Z。时间偏移量以秒计。Use UTC with optional milliseconds and offsets in seconds. |
| `samples` | 2–20,000 组，时间从 0 开始严格递增。每行包括同一时刻的基准方案、机动方案和威胁目标三维位置，单位 km。Provide synchronized three-component position vectors in km on one strictly increasing timeline starting at zero. |
| `commands` | 1–1,000 条，按时间排序。脉冲使用 `deltaVMps`（m/s），连续推力使用 `{"t":60,"thrustN":[0.2,0,0],"durationS":10}`（N、s）。Each event must fit within the sample window. Commands annotate existing trajectories. |
| `fuelKg` | 可选，两方案同一窗口内的推进剂消耗总量及其来源。Optional nonnegative totals in kg for the same interval, with provenance. Omit when unknown. |

三条轨迹需使用同一原点与轴向。若使用 RTN，所有位置和指令都应使用同一个参考轨道定义的基底。回放以威胁目标为绘图原点。最近距离按每对相邻样本间的相对位置进行线性插值，在每段内求最小值。采样过疏会漏掉真实轨迹的弯曲。该工具不进行动力学积分、不检查推力与轨迹的一致性、不从脉冲反推燃料，也不评估碰撞概率。

Use a common origin and axes for all three tracks. RTN requires the same reference orbit for both plans and all commands. The plot subtracts the threat position from both plans. Closest approach minimizes range along each relative line segment using every sample. Sparse sampling can miss trajectory curvature. The viewer does not integrate dynamics, validate commands against the trajectories, infer propellant use or estimate collision probability.
