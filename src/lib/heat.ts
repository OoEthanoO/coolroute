import type { SunPos } from "./solar";
import type { Edge } from "./graph";

const DEG = Math.PI / 180;

// OSM tree mapping in Claremont is sparse (19 mapped trees), so mapped trees are
// supplemented with a canopy prior by road class: dedicated footpaths and quiet
// residential streets in Claremont are heavily tree-lined; arterials are not.
// Urban canopy blocks 50-90% of solar radiation, so priors are substantial.
const CANOPY_PRIOR = [0.45, 0.25, 0.05];

/** Fraction of this edge that is shaded for the given sun position (0..1). */
export function shadeFraction(e: Edge, sun: SunPos): number {
  if (sun.altitudeDeg <= 0) return 1; // night
  const treeShade = Math.min(0.8, e.tree * 0.12 + CANOPY_PRIOR[e.road]);
  // Buildings shade more when the sun is low (long shadows) and when the street
  // runs perpendicular to the sun's azimuth (shadows fall across the street).
  const shadowReach = Math.min(1, 1 / Math.max(0.15, Math.tan(sun.altitudeDeg * DEG)) / 3.5);
  const orientation = 0.35 + 0.65 * Math.abs(Math.sin((e.bearing - sun.azimuthDeg) * DEG));
  const bldgShade = Math.min(0.55, e.bldg * 0.06) * shadowReach * orientation;
  const parkBonus = e.park ? 0.1 : 0;
  return Math.min(0.95, treeShade + bldgShade + parkBonus);
}

/** Effective sun exposure of this edge (0..1), including arterial heat-island penalty. */
export function exposure(e: Edge, sun: SunPos): number {
  let x = 1 - shadeFraction(e, sun);
  if (e.road === 2) x = Math.min(1, x * 1.15 + 0.04); // asphalt + traffic heat on arterials
  return x;
}

/** Edge cost for heat-aware routing: meters inflated by exposure. */
export function heatCost(e: Edge, sun: SunPos, heatWeight: number): number {
  return e.len * (1 + heatWeight * exposure(e, sun));
}

/** Scales heat load by how hot it actually feels right now. */
export function tempFactor(apparentF: number | null): number {
  if (apparentF == null) return 1;
  return Math.min(2.5, Math.max(0.2, (apparentF - 60) / 30));
}

export const WALK_SPEED_MPS = 1.35;
