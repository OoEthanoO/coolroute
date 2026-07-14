export interface Weather {
  tempF: number;
  apparentF: number;
  uv: number | null;
  /** where the reading came from, e.g. "NOAA station KCCB" */
  source: string;
}

const cToF = (c: number) => (c * 9) / 5 + 32;

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  return r.json();
}

interface NwsQuantity {
  value: number | null;
}

/** Live measured conditions from the nearest National Weather Service station. */
async function nwsObservation(lat: number, lng: number) {
  const pt = await getJson<{ properties: { observationStations: string } }>(
    `https://api.weather.gov/points/${lat.toFixed(4)},${lng.toFixed(4)}`
  );
  const stations = await getJson<{
    features: { properties: { stationIdentifier: string } }[];
  }>(pt.properties.observationStations);
  const station = stations.features[0]?.properties.stationIdentifier;
  if (!station) throw new Error("no station");
  const obs = await getJson<{
    properties: { temperature: NwsQuantity; heatIndex: NwsQuantity };
  }>(`https://api.weather.gov/stations/${station}/observations/latest`);
  const c = obs.properties.temperature.value;
  if (c == null) throw new Error("no temperature in observation");
  const hi = obs.properties.heatIndex.value;
  return { tempF: cToF(c), heatIndexF: hi == null ? null : cToF(hi), station };
}

/** Open-Meteo model values — fallback for temperature, only source for UV. */
async function openMeteo(lat: number, lng: number) {
  const d = await getJson<{
    current: { temperature_2m: number; apparent_temperature: number; uv_index: number };
  }>(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,apparent_temperature,uv_index&temperature_unit=fahrenheit`
  );
  return {
    tempF: d.current.temperature_2m,
    apparentF: d.current.apparent_temperature,
    uv: d.current.uv_index,
  };
}

export async function fetchWeather(lat: number, lng: number): Promise<Weather | null> {
  const [nws, om] = await Promise.allSettled([nwsObservation(lat, lng), openMeteo(lat, lng)]);
  const n = nws.status === "fulfilled" ? nws.value : null;
  const o = om.status === "fulfilled" ? om.value : null;
  if (!n && !o) return null;
  return {
    tempF: n?.tempF ?? o!.tempF,
    apparentF: n?.heatIndexF ?? o?.apparentF ?? n!.tempF,
    uv: o?.uv ?? null,
    source: n ? `NOAA station ${n.station}` : "Open-Meteo model",
  };
}
