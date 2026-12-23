export const researchTabs = {
  replay: ["三维避碰", "3D replay"],
  field: ["APF 势场", "APF field"],
  ablation: ["四组对比", "APF comparison"],
  timeline: ["闭环时间线", "MPC timeline"],
  compare: ["提前停机复测", "Cutoff retest"],
  bplane: ["B 平面", "B-plane"],
  tle: ["TLE 验证", "TLE validation"],
  predictions: ["未来轨迹", "MPC horizon"]
};

export type ResearchTab = keyof typeof researchTabs;

export function researchRoute(hash: string): ResearchTab | null {
  if (hash === "#research") return "field";
  if (!hash.startsWith("#research/")) return null;
  const key = hash.slice("#research/".length);
  return Object.hasOwn(researchTabs,key) ? key as ResearchTab : null;
}
