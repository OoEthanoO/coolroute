export interface SunPos {
  /** degrees above horizon; <= 0 means the sun is down */
  altitudeDeg: number;
  /** degrees clockwise from true north */
  azimuthDeg: number;
}

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/**
 * Solar position via the standard low-precision astronomical approximation
 * (accurate to ~0.01°, more than enough for shade modeling).
 */
export function sunAt(date: Date, lat: number, lng: number): SunPos {
  const d = date.getTime() / 86400000 - 10957.5; // days since J2000.0
  const g = rad(357.529 + 0.98560028 * d); // mean anomaly
  const q = 280.459 + 0.98564736 * d; // mean longitude (deg)
  const L = rad(q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)); // ecliptic longitude
  const e = rad(23.439 - 0.00000036 * d); // obliquity
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)); // right ascension
  const dec = Math.asin(Math.sin(e) * Math.sin(L)); // declination
  const gmst = 18.697374558 + 24.06570982441908 * d; // sidereal time (hours)
  const lstDeg = ((gmst * 15 + lng) % 360 + 360) % 360; // local sidereal (deg)
  const H = rad(lstDeg) - ra; // hour angle
  const phi = rad(lat);
  const altitude = Math.asin(
    Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H)
  );
  // measured from south, positive westward; convert to compass bearing
  const azFromSouth = Math.atan2(
    Math.sin(H),
    Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi)
  );
  return {
    altitudeDeg: deg(altitude),
    azimuthDeg: ((deg(azFromSouth) + 180) % 360 + 360) % 360,
  };
}
