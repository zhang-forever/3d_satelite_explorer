# Position covariance viewer / 位置协方差

Open the covariance view and download the synthetic example. Replace its
values with the position block from your own solution, then import the JSON.
The file stays in the browser. Importing a malformed file clears the current
plot to avoid attributing old results to a new object.

打开协方差视图，下载合成示例并替换为自己的数据。导入 UTF-8 JSON
文件，大小不超过 64 KiB。文件仅在浏览器内读取。导入失败会清除旧图，
以免误认成新目标的结果。

```json
{
  "target": "DEMO-01",
  "source": "Synthetic example",
  "epoch": "2026-12-23T00:00:00Z",
  "frame": "RTN",
  "unit": "m2",
  "covariance": [[400, 520, -70], [520, 6400, 180], [-70, 180, 900]]
}
```

| Field | Meaning / 说明 |
| --- | --- |
| `target` | Object identifier as a string / 目标标识字符串 |
| `source` | Product, solution or provenance / 数据来源与解算说明 |
| `epoch` | UTC instant ending in Z / UTC 历元，秒后可带 1–9 位小数 |
| `frame` | RTN in R,T,N order or TEME, GCRF, ITRF, EME2000 in X,Y,Z order / 参考系决定矩阵行列顺序 |
| `unit` | `m2` or `km2` for every matrix element / 矩阵元素单位为平方米或平方千米 |
| `covariance` | Symmetric, positive definite 3×3 position covariance / 三维位置协方差，必须对称正定 |

Both ellipsoids use the supplied frame and epoch. A full 6×6 state covariance
must first be reduced to its position block in the declared order. No frame
transformation, propagation, TLE fitting or calibration is performed.
For an internal scatter estimate, identify that interpretation in `source`.

若原始数据是 6×6 状态协方差，请按实际状态顺序提取位置子块。视图采用
输入参考系，原点为该历元的目标标称位置，不做坐标转换或时间传播。
若输入来自历史 TLE 内部离散度，请在来源中注明，避免将它解读为绝对轨道精度。

The viewer decomposes the matrix with symmetric Jacobi rotations. Principal
semi-axes A, B, C are sorted by decreasing eigenvalue. At level k each radius
is k times the square root of its eigenvalue. Eigenvector signs are arbitrary,
and repeated eigenvalues have no unique orientation within their eigenspace.
The symmetry tolerance is 1e−10 relative to the larger absolute entry in each
mirrored pair. To require a resolved 3D volume, the smallest eigenvalue must
exceed 64 times machine epsilon times the largest absolute matrix entry.

1σ 和 3σ 分别按主方向标准差的 1 倍和 3 倍绘制。半轴长度以米或千米表示，
按从大到小排列。对称性超出容差、非正定或数值上接近奇异的矩阵无法绘制
三维实体。图中倍数不直接表示三维概率覆盖率，也不能用于单独判定碰撞风险。
