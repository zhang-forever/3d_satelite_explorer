"use client";

import { useState } from "react";
import { covarianceExample, parseCovariance, type CovarianceData } from "@/lib/covariance-view";
import type { Locale } from "@/lib/i18n";
import { OrbitPlot, type XYZ } from "./OrbitPlot";

const labels = {
  zh: {
    load: "导入位置协方差 JSON", download: "下载示例", demo: "合成示例", reset: "恢复示例",
    imported: "已导入", source: "来源", both: "叠加", axis: "主半轴", reading: "正在读取…",
    note: "原点为目标标称位置，按输入历元和参考系绘制，不传播协方差。1σ 与 3σ 表示主半轴的标准差倍数，不等于三维覆盖率或碰撞概率。",
    read: "无法读取文件，请选择有效的 UTF-8 JSON。", size: "文件不能超过 64 KiB。",
    metadata: "target 和 source 必须是非空字符串。", epoch: "epoch 必须是有效的 UTC 时间，例如 2026-12-23T00:00:00Z。",
    frame: "frame 仅支持 RTN、TEME、GCRF、ITRF 或 EME2000。", unit: "unit 必须是 m2 或 km2。",
    matrix: "covariance 必须是 3×3 有限数值矩阵。", symmetry: "协方差矩阵不对称，请核对行列顺序。",
    positive: "绘制三维椭球需要正定矩阵，当前矩阵非正定或接近奇异。"
  },
  en: {
    load: "Import position covariance JSON", download: "Download example", demo: "Synthetic example", reset: "Restore example",
    imported: "Imported", source: "Source", both: "Overlay", axis: "Semi-axis", reading: "Reading…",
    note: "The origin is the nominal position in the supplied frame at the given epoch. No propagation is applied. The 1σ and 3σ scales multiply the principal standard deviations. They do not indicate 3D coverage or collision probability.",
    read: "Unable to read the file. Choose valid UTF-8 JSON.", size: "The file exceeds 64 KiB.",
    metadata: "Provide nonempty target and source strings.", epoch: "Use a valid UTC epoch such as 2026-12-23T00:00:00Z.",
    frame: "Use RTN, TEME, GCRF, ITRF or EME2000 for frame.", unit: "Use m2 or km2 for unit.",
    matrix: "Supply a 3×3 covariance matrix of finite numbers.", symmetry: "Asymmetric covariance. Check the row and column order.",
    positive: "A 3D ellipsoid needs a positive definite matrix. The input is non-positive definite or nearly singular."
  }
};

const exampleUrl = "data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(covarianceExample, null, 2));
const example = parseCovariance(covarianceExample);
const scales = [1, 3] as const;

function semiAxes(data: CovarianceData, scale: number): [XYZ, XYZ, XYZ] {
  const vector = (index: number): XYZ => {
    const { sigma, direction: [x, y, z] } = data.axes[index];
    const radius = sigma * scale;
    return [x * radius, y * radius, z * radius];
  };
  return [vector(0), vector(1), vector(2)];
}

export function CovarianceView({ locale }: { locale: Locale }) {
  const t = labels[locale];
  const [data, setData] = useState<CovarianceData | null>("error" in example ? null : example);
  const [error, setError] = useState<keyof typeof t | null>(null);
  const [reading, setReading] = useState(false);
  const [mode, setMode] = useState<1 | 3 | "both">("both");

  async function load(file: File) {
    setData(null);
    setError(null);
    if (file.size > 65536) {
      setError("size");
      return;
    }
    setReading(true);
    try {
      const parsed = parseCovariance(JSON.parse(await file.text()));
      if ("error" in parsed) setError(parsed.error);
      else setData(parsed);
    } catch {
      setError("read");
    } finally {
      setReading(false);
    }
  }

  const visible = scales.filter((scale) => mode === "both" || mode === scale);
  return (
    <div className="lab-view">
      <div className="lab-import">
        <label>
          {t.load}
          <input type="file" accept=".json,application/json" disabled={reading}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void load(file);
            }} />
        </label>
        <a href={exampleUrl} download="covariance-demo.json">{t.download}</a>
        {data !== example && !reading && !("error" in example) && (
          <button type="button" onClick={() => { setData(example); setError(null); }}>{t.reset}</button>
        )}
      </div>
      {reading && <p role="status">{t.reading}</p>}
      {error && <p role="alert" className="lab-error">{t[error]}</p>}
      {data && (
        <>
          <div className="lab-controls" style={{ overflowWrap: "anywhere" }}>
            <strong>{data === example ? t.demo : t.imported} · {data.target}</strong>
            <span>{data.frame} · {data.epoch}</span>
            <span>{t.source} · {data.source}</span>
          </div>
          <div className="lab-controls">
            {([1, 3, "both"] as const).map((option) => (
              <button type="button" key={option} aria-pressed={mode === option} onClick={() => setMode(option)}>
                {option === "both" ? t.both : option + "σ"}
              </button>
            ))}
          </div>
          <OrbitPlot
            locale={locale}
            extentHint={data.axes[0].sigma * 3}
            axes={data.frame === "RTN" ? ["R", "T", "N"] : ["X", "Y", "Z"]}
            unit={data.lengthUnit}
            ellipsoids={visible.map((scale) => ({
              center: [0, 0, 0],
              vectors: semiAxes(data, scale),
              color: scale === 1 ? "#fbbf24" : "#67e8f9",
              label: scale + "σ"
            }))}
          />
          <div className="lab-metrics">
            {data.axes.map(({ sigma }, i) => (
              <div key={i}>
                <small>{t.axis} {"ABC"[i]} · {visible.map((scale) => scale + "σ").join(" / ")}</small>
                <strong>{visible.map((scale) => Number((sigma * scale).toPrecision(5))).join(" / ")} {data.lengthUnit}</strong>
              </div>
            ))}
          </div>
          <p className="lab-note">{t.note}</p>
        </>
      )}
    </div>
  );
}
