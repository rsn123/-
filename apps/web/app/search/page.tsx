import Link from 'next/link';
import { searchEntities } from '@/lib/queries';
import { money } from '@/lib/format';

export const dynamic = 'force-dynamic';

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;
  const query = (q ?? '').trim();
  const results = query.length >= 2 ? await searchEntities(query) : [];

  return (
    <>
      <h1>Търсене</h1>
      <form className="searchbox" action="/search">
        <input
          type="search"
          name="q"
          defaultValue={query}
          placeholder="Фирма, община, институция или ЕИК…"
          aria-label="Търсене"
          autoFocus
        />
        <button type="submit">Търси</button>
      </form>

      {query.length >= 2 && (
        <p className="sub">
          {results.length
            ? `${results.length} резултата за „${query}"`
            : `Няма резултати за „${query}"`}
        </p>
      )}

      {results.length > 0 && (
        <div className="card">
          <div className="tablewrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Субект</th>
                  <th>Роля</th>
                  <th className="num">Получени</th>
                  <th className="num">Възложени</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r: any) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/subekt/${r.id}`}>{r.name}</Link>
                      {r.eik && <div className="muted">ЕИК {r.eik}</div>}
                    </td>
                    <td>
                      {r.is_buyer && <span className="tag">възложител</span>}
                      {r.is_supplier && <span className="tag">изпълнител</span>}
                      {!r.is_buyer && !r.is_supplier && Number(r.received_eur) > 0 && (
                        <span className="tag">получател на средства</span>
                      )}
                    </td>
                    <td className="num">{Number(r.received_eur) > 0 ? money(r.received_eur) : '—'}</td>
                    <td className="num">{Number(r.spent_eur) > 0 ? money(r.spent_eur) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
