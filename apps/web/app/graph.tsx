import Link from 'next/link';
import type { GraphNode, GraphEdge } from '@/lib/queries';

/**
 * Радиален SVG граф на връзките (сървърно рендериран, без JS библиотеки):
 * центърът е субектът, първи кръг — директни връзки, втори — техните връзки.
 */
export function EntityGraph({
  centerId,
  centerName,
  nodes,
  edges,
}: {
  centerId: number;
  centerName: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
}) {
  const W = 760;
  const H = 520;
  const cx = W / 2;
  const cy = H / 2;
  const R1 = 150;
  const R2 = 235;

  const ring1 = nodes.filter((n) => n.ring === 1);
  const pos = new Map<number, { x: number; y: number }>();
  pos.set(centerId, { x: cx, y: cy });
  ring1.forEach((n, i) => {
    const a = (2 * Math.PI * i) / Math.max(ring1.length, 1) - Math.PI / 2;
    pos.set(n.id, { x: cx + R1 * Math.cos(a), y: cy + R1 * Math.sin(a) });
  });
  for (const n of nodes.filter((n) => n.ring === 2)) {
    const parent = pos.get(n.parentId ?? centerId) ?? { x: cx, y: cy };
    const siblings = nodes.filter((s) => s.ring === 2 && s.parentId === n.parentId);
    const idx = siblings.indexOf(n);
    const baseAngle = Math.atan2(parent.y - cy, parent.x - cx);
    const spread = 0.55;
    const a = baseAngle + (idx - (siblings.length - 1) / 2) * spread;
    pos.set(n.id, { x: cx + R2 * Math.cos(a), y: cy + R2 * Math.sin(a) });
  }

  const short = (s: string) => (s.length > 26 ? s.slice(0, 24) + '…' : s);
  const nodeColor = (kind: string) =>
    kind === 'person' ? 'var(--accent)' : kind === 'institution' ? 'var(--muted)' : 'var(--bar)';

  return (
    <div className="tablewrap">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Граф на връзките на ${centerName}`}>
        {edges.map((e, i) => {
          const a = pos.get(e.from);
          const b = pos.get(e.to);
          if (!a || !b) return null;
          return (
            <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
              stroke="var(--border)" strokeWidth={e.linkType === 'consortium_member' ? 1.5 : 2} />
          );
        })}
        {nodes.map((n) => {
          const p = pos.get(n.id);
          if (!p) return null;
          return (
            <g key={n.id}>
              <a href={`/subekt/${n.id}`}>
                <circle cx={p.x} cy={p.y} r={n.ring === 1 ? 9 : 6} fill={nodeColor(n.kind)} />
                <text x={p.x} y={p.y - (n.ring === 1 ? 14 : 10)} textAnchor="middle"
                  fontSize={n.ring === 1 ? 11 : 10} fill="var(--fg)">
                  {short(n.name)}
                </text>
              </a>
            </g>
          );
        })}
        <circle cx={cx} cy={cy} r={13} fill="var(--accent)" stroke="var(--bg)" strokeWidth={2} />
        <text x={cx} y={cy + 28} textAnchor="middle" fontSize={12} fontWeight={700} fill="var(--fg)">
          {short(centerName)}
        </text>
      </svg>
      <p className="muted" style={{ margin: '4px 0 0' }}>
        🟡 фирма/обединение · 🟠 лице · ⚪ институция — кликни възел за профила му.
      </p>
    </div>
  );
}
