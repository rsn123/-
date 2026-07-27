import Link from 'next/link';
import type { BananaRow } from '@/lib/queries';

/** 🍌 скала: 5 банана, запълнени според score (0..1). */
export function BananaScale({ score }: { score: number }) {
  const filled = Math.round(score * 5);
  return (
    <span aria-label={`банан-индекс ${Math.round(score * 100)}%`} style={{ fontSize: '1.2rem', letterSpacing: 2 }}>
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} style={{ opacity: i < filled ? 1 : 0.18 }}>🍌</span>
      ))}
    </span>
  );
}

const COMPONENT_LABELS: Record<string, string> = {
  singleBidShare: 'Спечелено като единствен кандидат',
  directShare: 'Без конкурентна процедура',
  dependency: 'Зависимост от най-големия възложител',
  top5Share: 'Дял на парите при топ 5 изпълнители',
  linkedWinnersShare: 'Дял при свързани помежду си изпълнители',
};

/** Карта с банан-индекса и разбивка по компоненти за профилна страница. */
export function BananaCard({ row, roleLabel }: { row: BananaRow; roleLabel: string }) {
  const score = Number(row.score);
  const pctVal = Math.round(score * 100);
  return (
    <div className="card" style={{ borderLeft: '4px solid var(--bar)' }}>
      <h2 style={{ marginTop: 0 }}>
        Банан-индекс ({roleLabel}): {pctVal}% банан <BananaScale score={score} />
      </h2>
      <div className="tablewrap">
        <table className="data">
          <tbody>
            {Object.entries(row.components).map(([key, val]) => (
              <tr key={key}>
                <td>{COMPONENT_LABELS[key] ?? key}</td>
                <td className="num">{Math.round(Number(val) * 100)}%</td>
                <td style={{ width: '35%' }}>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: `${Math.max(1, Number(val) * 100)}%` }} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ marginBottom: 0 }}>
        Изчислен от {row.contracts_count} договора по официалните данни на ЦАИС ЕОП
        (методология {row.methodology_version}). Индексът е статистика за конкурентност,
        не твърдение за нарушение — <Link href="/metodologia">как го смятаме</Link>.
      </p>
    </div>
  );
}
