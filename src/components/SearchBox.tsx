"use client";

import { useEffect, useRef, useState } from "react";

interface Result {
  lat: number;
  lng: number;
  name: string;
}

interface NominatimHit {
  lat: string;
  lon: string;
  display_name: string;
}

// left,top,right,bottom of the routable area — used to BIAS results toward
// Claremont (not restrict them; anywhere on Earth can be searched)
const VIEWBOX = "-117.76,34.15,-117.67,34.06";

export default function SearchBox({
  label,
  accent,
  placeholder,
  onSelect,
}: {
  label: string;
  accent: string;
  placeholder: string;
  onSelect: (lat: number, lng: number, name: string) => void;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Result[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setResults(null);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  async function search() {
    const query = q.trim();
    if (!query || busy) return;
    setBusy(true);
    setError(null);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&viewbox=${VIEWBOX}&q=${encodeURIComponent(query)}`;
      const r = await fetch(url, { headers: { Accept: "application/json" } });
      if (!r.ok) throw new Error(String(r.status));
      const data: NominatimHit[] = await r.json();
      const res = data.map((d) => ({
        lat: parseFloat(d.lat),
        lng: parseFloat(d.lon),
        name: d.display_name
          .split(",")
          .slice(0, 3)
          .map((s) => s.trim())
          .join(", "),
      }));
      setResults(res);
      if (!res.length) setError("No matches — try a landmark, address, or street.");
    } catch {
      setError("Search failed — check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={boxRef} className="relative">
      <div className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-2.5 focus-within:border-sky-500">
        <span className={`text-xs font-extrabold ${accent}`}>{label}</span>
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => e.key === "Enter" && search()}
          placeholder={placeholder}
          className="w-full bg-transparent py-2 text-sm outline-none placeholder:text-slate-400"
        />
        <button
          onClick={search}
          disabled={busy}
          aria-label={`Search ${label}`}
          className="shrink-0 text-sm text-slate-500 hover:text-sky-600 disabled:opacity-50"
        >
          {busy ? "…" : "🔍"}
        </button>
      </div>
      {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
      {results && results.length > 0 && (
        <ul className="absolute z-[1100] mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
          {results.map((r, i) => (
            <li key={i} className={i > 0 ? "border-t border-slate-100" : ""}>
              <button
                className="w-full px-3 py-2 text-left text-sm hover:bg-sky-50"
                onClick={() => {
                  onSelect(r.lat, r.lng, r.name);
                  setQ(r.name);
                  setResults(null);
                }}
              >
                {r.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
