/**
 * Human-readable labels for CelesTrak SATCAT codes. Unknown codes fall back to
 * the raw code so new owners/sites never disappear from the detail panel.
 */
import type { Locale } from "@/lib/i18n";

type Label = { zh: string; en: string };

const OWNER_LABELS: Record<string, Label> = {
  US: { zh: "美国", en: "United States" },
  PRC: { zh: "中国", en: "China" },
  CIS: { zh: "独联体/俄罗斯", en: "CIS / Russia" },
  UK: { zh: "英国", en: "United Kingdom" },
  JPN: { zh: "日本", en: "Japan" },
  IT: { zh: "意大利", en: "Italy" },
  IND: { zh: "印度", en: "India" },
  GER: { zh: "德国", en: "Germany" },
  SKOR: { zh: "韩国", en: "South Korea" },
  FR: { zh: "法国", en: "France" },
  ESA: { zh: "欧洲航天局", en: "ESA" },
  CA: { zh: "加拿大", en: "Canada" },
  SPN: { zh: "西班牙", en: "Spain" },
  ITSO: { zh: "国际通信卫星组织", en: "Intelsat" },
  EUME: { zh: "欧洲气象卫星组织", en: "EUMETSAT" },
  ISRA: { zh: "以色列", en: "Israel" },
  LUXE: { zh: "卢森堡", en: "Luxembourg" },
  ISS: { zh: "国际空间站计划", en: "ISS partnership" },
  TBD: { zh: "未定", en: "To be determined" }
};

const LAUNCH_SITE_LABELS: Record<string, Label> = {
  AFETR: { zh: "卡纳维拉尔角（东部靶场）", en: "Cape Canaveral (Eastern Range)" },
  AFWTR: { zh: "范登堡（西部靶场）", en: "Vandenberg (Western Range)" },
  TYMSC: { zh: "拜科努尔", en: "Baikonur" },
  PLMSC: { zh: "普列谢茨克", en: "Plesetsk" },
  VOSTO: { zh: "东方航天发射场", en: "Vostochny" },
  FRGUI: { zh: "库鲁（法属圭亚那）", en: "Kourou, French Guiana" },
  SRILR: { zh: "斯里哈里科塔", en: "Sriharikota" },
  JSC: { zh: "酒泉卫星发射中心", en: "Jiuquan" },
  XICLF: { zh: "西昌卫星发射中心", en: "Xichang" },
  WSC: { zh: "文昌航天发射场", en: "Wenchang" },
  TAISC: { zh: "太原卫星发射中心", en: "Taiyuan" },
  TANSC: { zh: "种子岛宇宙中心", en: "Tanegashima" },
  RLLB: { zh: "火箭实验室马希亚半岛", en: "Rocket Lab Mahia" },
  STARB: { zh: "星舰基地（博卡奇卡）", en: "Starbase, Boca Chica" },
  YSLA: { zh: "亚斯内发射场", en: "Yasny" }
};

const OPS_STATUS_LABELS: Record<string, Label> = {
  "+": { zh: "运行中", en: "Operational" },
  "-": { zh: "非运行", en: "Nonoperational" },
  P: { zh: "部分运行", en: "Partially operational" },
  B: { zh: "备份", en: "Backup / standby" },
  S: { zh: "备用", en: "Spare" },
  X: { zh: "延长任务", en: "Extended mission" },
  D: { zh: "已再入", en: "Decayed" }
};

function label(map: Record<string, Label>, code: string | undefined, locale: Locale) {
  if (!code) return null;
  const entry = map[code];
  return entry ? entry[locale] : code;
}

export function formatOwner(code: string | undefined, locale: Locale) {
  return label(OWNER_LABELS, code, locale);
}

export function formatLaunchSite(code: string | undefined, locale: Locale) {
  return label(LAUNCH_SITE_LABELS, code, locale);
}

export function formatOpsStatus(code: string | undefined, locale: Locale) {
  return label(OPS_STATUS_LABELS, code, locale);
}

/** Radar cross-section with the customary size class: L > 1 m², M > 0.1 m². */
export function formatRcs(rcsM2: number | undefined, locale: Locale): string | null {
  if (rcsM2 === undefined || !Number.isFinite(rcsM2)) return null;
  const size =
    rcsM2 > 1
      ? locale === "zh" ? "大" : "L"
      : rcsM2 > 0.1
        ? locale === "zh" ? "中" : "M"
        : locale === "zh" ? "小" : "S";
  const value = rcsM2 >= 10 ? rcsM2.toFixed(0) : rcsM2.toFixed(2);
  return `${value} m² (${size})`;
}

/** Format a frequency in Hz as MHz with up to three trimmed decimals. */
export function formatMHz(hz: number): string {
  if (!Number.isFinite(hz) || hz <= 0) return "";
  return `${(hz / 1e6).toFixed(3).replace(/\.?0+$/, "")} MHz`;
}
