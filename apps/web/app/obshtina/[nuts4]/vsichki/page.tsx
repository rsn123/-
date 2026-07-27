import Link from 'next/link';
import { notFound } from 'next/navigation';
import { sql } from '@banan/db';
import {
  municipalitySuppliersPage,
  municipalitySubsidiesPage,
  type MunListSort,
  type SortDir,
} from '@/lib/queries';
import { money, num, bgDate } from '@/lib/format';
import { BananaScale } from '@/app/banana';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 50;
const SORTS: Array<{ key: MunListSort; label: string }> = [
  { key: 'amount', label: 'Сума' },
  { key: 'banana', label: '🍌 Банани' },
  { key: 'date', label: 'Последна дата' },
  { key: 'contracts', label: 'Брой' },
];

function buildHref(base: string, p: { vid: string; sort: string; dir: string; page: number }) {
  return `${base}?vid=${p.vid}&sort=${p.sort}&dir=${p.dir}&page=${p.page}`;
}

export default async function VsichkiPage({
  params,
  searchParams,
}: {
  params: Promise<{ nuts4: string }>;
  searchParams: Promise<{ vid?: string; sort?: string; dir?: string; page?: string }>;
}) {
  const { nuts4 } = await params;
  const sp = await searchParams;
  const vid = sp.vid === 'subsidii' ? 'subsidii' : 'porachki';
  const sort: MunListSort = (['amount', 'date', 'banana', 'contracts'] as const).includes(sp.sort as any)
    ? (sp.sort as MunListSort)
    : vid === 'subsidii' ? 'amount' : 'amount';
  const dir: SortDir = sp.dir === 'asc' ? 'asc' : 'desc';
  const page = Math.max(1, Number(sp.page) || 1);

  const [mun] = await sql`SELECT * FROM municipalities WHERE nuts4 = ${nuts4}`;
  if (!mun) notFound();

  const { rows, total } =
    vid === 'subsidii'
      ? await municipalitySubsidiesPage(mun.name as string, sort, dir, page, PAGE_SIZE)
      : await municipalitySuppliersPage(mun.id as number, sort, dir, page, PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const base = `/obshtina/${nuts4}/vsichki`;

  return (
    <>
      <h1>Община {mun.name} — {vid === 'subsidii' ? 'всички субсидианти' : 'всички изпълнители'}</h1>
      <p className="sub">
        {num(total)} {vid === 'subsidii' ? 'бенефициенти на земеделски субсидии' : 'изпълнители по обществени поръчки'} ·{' '}
        <Link href={`/obshtina/${nuts4}`}>← профил на общината</Link>
      </p>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', margin: '12px 0' }}>
        <span className="muted">Вид:</span>
        <Link href={buildHref(base, { vid: 'porachki', sort: 'amount', dir: 'desc', page: 1 })}
          className={vid === 'porachki' ? 'tag' : undefined}>Обществени поръчки</Link>
        <Link href={buildHref(base, { vid: 'subsidii', sort: 'amount', dir: 'desc', page: 1 })}
          className={vid === 'subsidii' ? 'tag' : undefined}>Земеделски субсидии</Link>
        <span className="muted" style={{ marginLeft: 12 }}>Подреди по:</span>
        {SORTS.map((s) => {
          const active = sort === s.key;
          const nextDir = active && dir === 'desc' ? 'asc' : 'desc';
          return (
            <Link key={s.key} href={buildHref(base, { vid, sort: s.key, dir: nextDir, page: 1 })}
              className={active ? 'tag' : undefined}>
              {s.label}{active ? (dir === 'desc' ? ' ↓' : ' ↑') : ''}
            </Link>
          );
        })}
      </div>

      <div className="card">
        <div className="tablewrap">
          <table className="data">
            <thead>
              <tr>
                <th>#</th>
                <th>{vid === 'subsidii' ? 'Бенефициент' : 'Изпълнител'}</th>
                <th className="num">Сума</th>
                <th className="num">{vid === 'subsidii' ? 'Години' : 'Договори'}</th>
                <th className="num">Последно</th>
                <th>Банан-индекс</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r: any, i: number) => (
                <tr key={r.id}>
                  <td className="muted">{(page - 1) * PAGE_SIZE + i + 1}</td>
                  <td>
                    <Link href={`/subekt/${r.id}`}>{r.name}</Link>
                    {r.eik && <div className="muted">ЕИК {r.eik}</div>}
                  </td>
                  <td className="num">{money(r.total_eur)}</td>
                  <td className="num">{num(r.contracts)}</td>
                  <td className="num">{bgDate(r.last_date)}</td>
                  <td>
                    {r.banana != null
                      ? <>{Math.round(Number(r.banana) * 100)}% <BananaScale score={Number(r.banana)} /></>
                      : <span className="muted">няма индекс*</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {pages > 1 && (
          <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 0 }}>
            {page > 1 && <Link href={buildHref(base, { vid, sort, dir, page: page - 1 })}>« предишна</Link>}
            {Array.from({ length: pages }, (_, i) => i + 1)
              .filter((p) => p === 1 || p === pages || Math.abs(p - page) <= 3)
              .map((p, idx, arr) => (
                <span key={p}>
                  {idx > 0 && arr[idx - 1] !== p - 1 && <span className="muted">… </span>}
                  {p === page ? <strong>{p}</strong> : <Link href={buildHref(base, { vid, sort, dir, page: p })}>{p}</Link>}
                </span>
              ))}
            {page < pages && <Link href={buildHref(base, { vid, sort, dir, page: page + 1 })}>следваща »</Link>}
          </p>
        )}
      </div>

      <p className="muted">
        * Банан-индекс се изчислява при ≥ 3 договора и ≥ 100 000 € общо за изпълнителя
        (виж <Link href="/metodologia">методологията</Link>). Сумите тук са само от
        {vid === 'subsidii' ? ' субсидиите в тази община' : ' договорите с възложители на тази община'};
        индексът е за цялостната дейност на субекта.
      </p>
    </>
  );
}
