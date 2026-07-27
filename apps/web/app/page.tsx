import Link from 'next/link';
import { homeStats, topSuppliers, topBuyers, topBananas } from '@/lib/queries';
import { money, num, bgDate } from '@/lib/format';
import { BananaScale } from '@/app/banana';

export const dynamic = 'force-dynamic';

function TopTable({ rows, title }: { rows: Awaited<ReturnType<typeof topSuppliers>>; title: string }) {
  const max = rows.length ? Number(rows[0].total_eur) : 0;
  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>{title}</h2>
      <div className="tablewrap">
        <table className="data">
          <thead>
            <tr>
              <th>Субект</th>
              <th className="num">Сума</th>
              <th className="num">Договори</th>
              <th style={{ width: '25%' }} />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <Link href={`/subekt/${r.id}`}>{r.name}</Link>
                  {r.eik && <div className="muted">ЕИК {r.eik}</div>}
                </td>
                <td className="num">{money(r.total_eur)}</td>
                <td className="num">{num(r.contracts)}</td>
                <td>
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{ width: `${max ? Math.max(2, (Number(r.total_eur) / max) * 100) : 0}%` }}
                    />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function BananaTable({ rows }: { rows: any[] }) {
  return (
    <div className="card" style={{ borderLeft: '4px solid var(--bar)' }}>
      <h2 style={{ marginTop: 0 }}>Най-узрели банани 🍌 — най-нисък сигнал за конкуренция</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Изпълнители с ≥ 1 млн. € възложени средства, подредени по <Link href="/metodologia">банан-индекс</Link>.
      </p>
      <div className="tablewrap">
        <table className="data">
          <thead>
            <tr>
              <th>Изпълнител</th>
              <th className="num">Индекс</th>
              <th>Банани</th>
              <th className="num">Сума</th>
              <th className="num">Договори</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <Link href={`/subekt/${r.id}`}>{r.name}</Link>
                  {r.eik && <div className="muted">ЕИК {r.eik}</div>}
                </td>
                <td className="num">{Math.round(Number(r.score) * 100)}%</td>
                <td><BananaScale score={Number(r.score)} /></td>
                <td className="num">{money(r.total_eur)}</td>
                <td className="num">{num(r.contracts_count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default async function Home() {
  const [stats, suppliers, buyers, bananas] = await Promise.all([
    homeStats(),
    topSuppliers(),
    topBuyers(),
    topBananas(),
  ]);
  return (
    <>
      <h1>Кой получава публичните пари на България?</h1>
      <p className="sub">
        Обществени поръчки от ЦАИС ЕОП{stats.from_day && <> · данни {bgDate(stats.from_day)} — {bgDate(stats.to_day)}</>}.
        Всяка цифра води към официалния документ.
      </p>

      <form className="searchbox" action="/search">
        <input
          type="search"
          name="q"
          placeholder="Търси фирма, община, институция или ЕИК…"
          aria-label="Търсене"
        />
        <button type="submit">Търси</button>
      </form>

      <div className="stats">
        <div className="stat"><div className="v">{money(stats.total_eur)}</div><div className="l">обществени поръчки ({num(stats.contracts)} договора)</div></div>
        <div className="stat"><div className="v">{money(stats.isun_eur)}</div><div className="l">еврофондове — реално изплатени ({num(stats.isun_flows)} проекта)</div></div>
        <div className="stat"><div className="v">{money(stats.dfz_eur)}</div><div className="l">земеделски субсидии ({num(stats.dfz_flows)} бенефициенти)</div></div>
        <div className="stat"><div className="v">{num(stats.buyers)} / {num(stats.suppliers)}</div><div className="l">възложители / изпълнители</div></div>
      </div>

      <BananaTable rows={bananas} />
      <TopTable rows={suppliers} title="Топ изпълнители — кой взима най-много" />
      <TopTable rows={buyers} title="Топ възложители — кой харчи най-много" />
    </>
  );
}
