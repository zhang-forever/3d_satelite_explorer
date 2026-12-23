import { createRoot } from "react-dom/client";
import { gunzipSync, strFromU8 } from "fflate";
import { ResearchView, type ResearchBatch } from "@/components/ResearchView";

const data = JSON.parse(document.getElementById("batch")!.textContent!);
const batch: ResearchBatch = {
  ...data,
  report(side,profile) {
    const bytes = Uint8Array.from(atob(data.reports[side][profile]), c => c.charCodeAt(0));
    return JSON.parse(strFromU8(gunzipSync(bytes)));
  }
};
createRoot(document.getElementById("root")!).render(
  <article className="orbit-lab">
    <header><h2>自主避碰 · MPC 实验</h2><small>本地离线 · {batch.profiles.length} 组配对工况</small></header>
    <ResearchView locale="zh" batch={batch}/>
    <details><summary>输入文件 SHA-256</summary>
      {Object.keys(data.hashes).map(file => <p key={file}>{file} · <code>{data.hashes[file]}</code></p>)}
    </details>
  </article>
);
