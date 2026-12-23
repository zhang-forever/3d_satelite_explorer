/** A CelesTrak OMM/GPV record, kept in its wire form (numbers arrive as strings). */
export type OmmRecord = {
  OBJECT_NAME: string;
  OBJECT_ID?: string;
  EPOCH: string;
  MEAN_MOTION: number | string;
  ECCENTRICITY: number | string;
  INCLINATION: number | string;
  RA_OF_ASC_NODE: number | string;
  ARG_OF_PERICENTER: number | string;
  MEAN_ANOMALY: number | string;
  EPHEMERIS_TYPE?: number | string;
  CLASSIFICATION_TYPE?: string;
  NORAD_CAT_ID: number | string;
  ELEMENT_SET_NO?: number | string;
  REV_AT_EPOCH?: number | string;
  BSTAR?: number | string;
  MEAN_MOTION_DOT?: number | string;
  MEAN_MOTION_DDOT?: number | string;
};

/** How the globe paints the object cloud. */
export type ColorMode = "group" | "class" | "altitude" | "shadow";

export type OrbitRegime = "LEO" | "MEO" | "GEO" | "HEO";

/** Classical element summary used by the selected-object inspector. */
export type KeplerianSummary = {
  regime: OrbitRegime;
  periodMinutes: number;
  apogeeKm: number;
  perigeeKm: number;
  inclinationDeg: number;
  eccentricity: number;
  raanDeg: number;
  argOfPericenterDeg: number;
  meanAnomalyDeg: number;
  meanMotion: number;
  bstar: number | null;
};

export type PropagatedObject = {
  id: string;
  name: string;
  objectId: string | null;
  noradId: string;
  epoch: string;
  latitude: number;
  longitude: number;
  altitudeKm: number;
  speedKmS: number;
  positionKm: { x: number; y: number; z: number };
  scene: { x: number; y: number; z: number };
  /** Earth-fixed velocity in the scene basis (Earth radii per second). */
  sceneVel?: { x: number; y: number; z: number };
  /**
   * Previous lookahead snapshot (interpolation endpoint A). Absent on fixtures
   * and single-snapshot builds, which then render exactly at `scene`.
   */
  prevScene?: { x: number; y: number; z: number };
  prevSceneVel?: { x: number; y: number; z: number };
  error: string | null;
  objectType: ObjectClass;
  groupId: string;
  inShadow: boolean;
  /** Fraction of the solar disk visible, `0` umbra … `1` full sunlight. */
  light?: number;
};

export type ObjectClass = "payload" | "debris" | "rocket" | "unknown";

/** Fallback colour per object class, shared by the 3D scene and the UI legend. */
export const OBJECT_CLASS_COLORS: Record<ObjectClass, string> = {
  payload: "#22d3ee",
  debris: "#ef4444",
  rocket: "#c084fc",
  unknown: "#94a3b8"
};

export type EciState = {
  positionKm: { x: number; y: number; z: number };
  velocityKmS: { x: number; y: number; z: number };
};

/** Next crossing between sunlight and Earth's shadow for one object. */
export type IlluminationTransition = {
  /** ISO instant of the crossing. */
  at: string;
  /** True for sunlight -> shadow, false for shadow -> sunlight. */
  enteringShadow: boolean;
};

export type RendezvousResult = {
  primaryId: string;
  secondaryId: string;
  start: string;
  end: string;
  closestAt: string;
  missDistanceKm: number;
  relativeSpeedKmS: number;
  currentDistanceKm: number | null;
  samples: number;
};

export type EncounterFrame = {
  offsetKm: [number, number, number];
  /** Inertial velocity difference projected onto instantaneous primary RTN axes. */
  velocityKmS: [number, number, number];
  planeAngleDeg: number;
};

export type RendezvousScanHit = {
  frame?: EncounterFrame | null;
  noradId: string;
  name: string;
  groupId: string;
  /** Object class derived from the record name (optional for old fixtures). */
  objectType?: ObjectClass;
  closestAt: string;
  missDistanceKm: number;
  relativeSpeedKmS: number;
  currentDistanceKm: number | null;
  closestLatitudeDeg: number | null;
  closestLongitudeDeg: number | null;
  closestAltitudeKm: number | null;
};

export function dedupeByNorad<T extends { record: OmmRecord }>(rows: T[]): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const row of rows) {
    const id = String(row.record.NORAD_CAT_ID);
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push(row);
  }
  return unique;
}
