import { GeoPoint, XYPoint } from '../types/atc';

const METERS_PER_DEG_LAT = 111320;

export function geoToXY(point: GeoPoint, origin: GeoPoint): XYPoint {
  const cosLat = Math.cos((origin.lat * Math.PI) / 180);
  return {
    x: (point.lon - origin.lon) * METERS_PER_DEG_LAT * cosLat,
    y: (point.lat - origin.lat) * METERS_PER_DEG_LAT,
  };
}

export function xyToGeo(pt: XYPoint, origin: GeoPoint): GeoPoint {
  const cosLat = Math.cos((origin.lat * Math.PI) / 180);
  return {
    lat: origin.lat + pt.y / METERS_PER_DEG_LAT,
    lon: origin.lon + pt.x / (METERS_PER_DEG_LAT * cosLat),
  };
}

export function distXY(a: XYPoint, b: XYPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.hypot(dx, dy);
}

/**
 * Heading in degrees clockwise from North (0 = N, 90 = E, 180 = S, 270 = W)
 */
export function bearingXY(from: XYPoint, to: XYPoint): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const rad = Math.atan2(dx, dy);
  return ((rad * 180) / Math.PI + 360) % 360;
}

export function headingToUnitXY(headingDeg: number): XYPoint {
  const rad = (headingDeg * Math.PI) / 180;
  return { x: Math.sin(rad), y: Math.cos(rad) };
}

/**
 * Signed smallest angular difference (target - current) in [-180, 180]
 */
export function angleDiffDeg(current: number, target: number): number {
  let diff = ((target - current + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return diff;
}

export function normalizeHeading(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export function lerpXY(a: XYPoint, b: XYPoint, t: number): XYPoint {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  };
}

/**
 * Closest point on segment AB to point P, plus parameter t in [0, 1]
 */
export function closestPointOnSegment(
  p: XYPoint,
  a: XYPoint,
  b: XYPoint
): { point: XYPoint; t: number; dist: number } {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-6) {
    return { point: a, t: 0, dist: distXY(p, a) };
  }
  let t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const proj = { x: a.x + t * abx, y: a.y + t * aby };
  return { point: proj, t, dist: distXY(p, proj) };
}

/**
 * Segment-segment intersection in XY space
 */
export function segmentIntersection(
  a1: XYPoint,
  a2: XYPoint,
  b1: XYPoint,
  b2: XYPoint
): XYPoint | null {
  const d1x = a2.x - a1.x;
  const d1y = a2.y - a1.y;
  const d2x = b2.x - b1.x;
  const d2y = b2.y - b1.y;
  const denom = d1x * d2y - d1y * d2x;
  if (Math.abs(denom) < 1e-6) return null;
  const t = ((b1.x - a1.x) * d2y - (b1.y - a1.y) * d2x) / denom;
  const u = ((b1.x - a1.x) * d1y - (b1.y - a1.y) * d1x) / denom;
  if (t >= -0.02 && t <= 1.02 && u >= -0.02 && u <= 1.02) {
    return {
      x: a1.x + t * d1x,
      y: a1.y + t * d1y,
    };
  }
  return null;
}

export function ktsToMetersPerSec(kts: number): number {
  return kts * 0.514444;
}

export function metersToNm(meters: number): number {
  return meters / 1852;
}

export function nmToMeters(nm: number): number {
  return nm * 1852;
}

export function formatSimTime(sec: number): string {
  const baseHours = 14; // 14:00Z
  const totalSec = Math.floor(sec);
  const h = (baseHours + Math.floor(totalSec / 3600)) % 24;
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}Z`;
}
