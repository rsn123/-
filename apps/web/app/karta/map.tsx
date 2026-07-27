'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

type Metric = 'total' | 'banana';
type MunStat = { nuts4: string; name: string; total_eur: number; contracts: number; banana: number | null };

/*
 * Последователни стълбици (една и съща за двата показателя, по един показател на екран).
 * Светлота: монотонна; съседни стъпки CVD ΔE ≥ 13 (проверено с validate_palette.js).
 */
const RAMP_LIGHT = ['#f5dd90', '#ecc239', '#c99a19', '#8a6d00', '#5c4a05'];
const RAMP_DARK = ['#4a3f14', '#6d5a10', '#a88c1e', '#d4b032', '#f0d868'];
const NO_DATA_LIGHT = '#eceae0';
const NO_DATA_DARK = '#26251c';

function fmtEur(v: number): string {
  if (v >= 1e9) return (v / 1e9).toFixed(1).replace('.', ',') + ' млрд €';
  if (v >= 1e6) return (v / 1e6).toFixed(1).replace('.', ',') + ' млн €';
  if (v >= 1e3) return Math.round(v / 1e3) + ' хил €';
  return Math.round(v) + ' €';
}

/** Квантилни прагове (5 класа) от ненулевите стойности. */
function breaks(values: number[]): number[] {
  const sorted = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (sorted.length < 5) return [0, 0, 0, 0];
  return [0.2, 0.4, 0.6, 0.8].map((q) => sorted[Math.floor(q * (sorted.length - 1))]);
}

export default function MunicipalityMap() {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [metric, setMetric] = useState<Metric>('total');
  const [stats, setStats] = useState<MunStat[]>([]);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setDark(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    fetch('/api/karta').then((r) => r.json()).then(setStats);
  }, []);

  const router = useRouter();

  useEffect(() => {
    if (!el.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: el.current,
      style: { version: 8, sources: {}, layers: [] },
      bounds: [
        [22.2, 41.1],
        [28.7, 44.3],
      ],
      fitBoundsOptions: { padding: 16 },
      attributionControl: false,
      dragRotate: false,
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }));
    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution: 'Граници: yurukov/Bulgaria-geocoding · Данни: ЦАИС ЕОП',
      }),
    );
    map.on('load', () => {
      map.addSource('mun', { type: 'geojson', data: '/geo/municipalities.geojson', promoteId: 'nuts4' });
      map.addLayer({
        id: 'mun-fill',
        type: 'fill',
        source: 'mun',
        paint: { 'fill-color': '#ccc', 'fill-opacity': 1 },
      });
      map.addLayer({
        id: 'mun-line',
        type: 'line',
        source: 'mun',
        paint: { 'line-color': 'rgba(120,120,110,0.45)', 'line-width': 0.6 },
      });
      mapRef.current = map;
      // тригер на оцветяването, ако статистиката е дошла преди картата
      setStats((s) => [...s]);
    });

    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false });
    map.on('mousemove', 'mun-fill', (e) => {
      const f = e.features?.[0];
      if (!f) return;
      map.getCanvas().style.cursor = 'pointer';
      const s = f.state as Partial<MunStat>;
      const name = (f.properties as any).name;
      const bananaTxt =
        s.banana != null ? `${Math.round((s.banana as number) * 100)}% банан` : 'няма индекс';
      popup
        .setLngLat(e.lngLat)
        .setHTML(
          `<strong>Община ${name}</strong><br/>${fmtEur(s.total_eur ?? 0)} · ${s.contracts ?? 0} договора<br/>🍌 ${bananaTxt}`,
        )
        .addTo(map);
    });
    map.on('mouseleave', 'mun-fill', () => {
      map.getCanvas().style.cursor = '';
      popup.remove();
    });
    map.on('click', 'mun-fill', (e) => {
      const f = e.features?.[0];
      if (f) router.push(`/obshtina/${(f.properties as any).nuts4}`);
    });
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // оцветяване при промяна на метрика/данни/тема
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !stats.length || !map.getLayer('mun-fill')) return;
    const ramp = dark ? RAMP_DARK : RAMP_LIGHT;
    const noData = dark ? NO_DATA_DARK : NO_DATA_LIGHT;

    for (const s of stats) {
      map.setFeatureState(
        { source: 'mun', id: s.nuts4 },
        { total_eur: s.total_eur, contracts: s.contracts, banana: s.banana },
      );
    }

    let expr: any;
    if (metric === 'total') {
      const b = breaks(stats.map((s) => s.total_eur));
      expr = [
        'case',
        ['==', ['coalesce', ['feature-state', 'total_eur'], 0], 0],
        noData,
        ['step', ['feature-state', 'total_eur'], ramp[0], b[0], ramp[1], b[1], ramp[2], b[2], ramp[3], b[3], ramp[4]],
      ];
      setLegend(b.map(fmtEur));
    } else {
      expr = [
        'case',
        ['==', ['coalesce', ['feature-state', 'banana'], -1], -1],
        noData,
        ['step', ['feature-state', 'banana'], ramp[0], 0.2, ramp[1], 0.35, ramp[2], 0.5, ramp[3], 0.65, ramp[4]],
      ];
      setLegend(['20%', '35%', '50%', '65%']);
    }
    map.setPaintProperty('mun-fill', 'fill-color', expr);
  }, [metric, stats, dark]);

  const [legend, setLegend] = useState<string[]>([]);
  const ramp = dark ? RAMP_DARK : RAMP_LIGHT;

  const top = [...stats].sort((a, b) =>
    metric === 'total' ? b.total_eur - a.total_eur : (b.banana ?? -1) - (a.banana ?? -1),
  ).slice(0, 15);

  return (
    <>
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap', margin: '10px 0' }}>
        <label><input type="radio" name="metric" checked={metric === 'total'} onChange={() => setMetric('total')} /> Възложени средства</label>
        <label><input type="radio" name="metric" checked={metric === 'banana'} onChange={() => setMetric('banana')} /> Банан-индекс 🍌</label>
        <span className="muted" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          ниско
          {ramp.map((c) => (
            <span key={c} style={{ width: 22, height: 12, background: c, display: 'inline-block', borderRadius: 2 }} />
          ))}
          високо
        </span>
      </div>
      <div ref={el} style={{ height: '62vh', minHeight: 380, borderRadius: 10, border: '1px solid var(--border)' }} />
      {legend.length > 0 && (
        <p className="muted" style={{ marginTop: 6 }}>
          Прагове на класовете: {legend.join(' · ')} (квантили). Кликни община за детайли.
        </p>
      )}
      <div className="card">
        <h2 style={{ marginTop: 0 }}>
          Топ 15 общини по {metric === 'total' ? 'възложени средства' : 'банан-индекс'}
        </h2>
        <div className="tablewrap">
          <table className="data">
            <thead>
              <tr><th>Община</th><th className="num">Средства</th><th className="num">Договори</th><th className="num">🍌</th></tr>
            </thead>
            <tbody>
              {top.map((s) => (
                <tr key={s.nuts4}>
                  <td><a href={`/obshtina/${s.nuts4}`}>{s.name}</a></td>
                  <td className="num">{fmtEur(s.total_eur)}</td>
                  <td className="num">{s.contracts}</td>
                  <td className="num">{s.banana != null ? Math.round(s.banana * 100) + '%' : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
