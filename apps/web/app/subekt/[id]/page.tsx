import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  entityById,
  supplierProfile,
  buyerProfile,
  entityContracts,
  bananaFor,
  entityFlowSummary,
  entityGrantsAndSubsidies,
  entityPaidFlows,
  entityGraph,
  entityLinksList,
  type ContractSort,
  type SortDir,
} from '@/lib/queries';
import { EntityGraph } from '@/app/graph';
import { money, num, pct, bgDate } from '@/lib/format';
import { BananaCard } from '@/app/banana';

export const dynamic = 'force-dynamic';

/** Заглавие на колона с линк за сортиране (сменя посоката при повторен клик). */
function SortHeader({
  label,
  col,
  cur,
  dir,
  base,
}: {
  label: string;
  col: ContractSort;
  cur: ContractSort;
  dir: SortDir;
  base: string;
}) {
  const active = cur === col;
  const nextDir = active && dir === 'desc' ? 'asc' : 'desc';
  const arrow = active ? (dir === 'desc' ? ' ↓' : ' ↑') : '';
  return (
    <Link href={`${base}?sort=${col}&dir=${nextDir}`} style={{ whiteSpace: 'nowrap' }}>
      {label}{arrow}
    </Link>
  );
}

export default async function EntityPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sort?: string; dir?: string }>;
}) {
  const { id: idStr } = await params;
  const sp = await searchParams;
  const id = Number(idStr);
  if (!Number.isFinite(id)) notFound();

  const sort: ContractSort = sp.sort === 'amount' ? 'amount' : 'date';
  const dir: SortDir = sp.dir === 'asc' ? 'asc' : 'desc';

  const entity: any = await entityById(id);
  if (!entity) notFound();

  const [supplier, buyer, contracts, bananas, flowSummary, grants, paid, graph, links] =
    await Promise.all([
      entity.is_supplier ? supplierProfile(id) : null,
      entity.is_buyer ? buyerProfile(id) : null,
      entityContracts(id, sort, dir),
      bananaFor(id),
      entityFlowSummary(id),
      entityGrantsAndSubsidies(id),
      entityPaidFlows(id),
      entityGraph(id),
      entityLinksList(id),
    ]);
  const supplierBanana = bananas.find((b) => b.role === 'supplier');
  const buyerBanana = bananas.find((b) => b.role === 'buyer');
  const SOURCE_LABELS: Record<string, string> = {
    eop: 'Обществени поръчки (ЦАИС ЕОП)',
    isun: 'Еврофондове (ИСУН)',
    dfz: 'Земеделски субсидии (ДФЗ)',
  };

  return (
    <>
      <h1>{entity.name}</h1>
      <p className="sub">
        {entity.eik && <>ЕИК {entity.eik} · </>}
        {entity.is_buyer && <span className="tag">възложител</span>}
        {entity.is_supplier && <span className="tag">изпълнител</span>}
        {entity.buyer_type && <span className="muted"> {entity.buyer_type}</span>}
      </p>

      {flowSummary.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Получени публични средства по източник</h2>
          <div className="stats">
            {flowSummary.map((f: any) => (
              <div className="stat" key={f.source}>
                <div className="v">{money(f.total_eur)}</div>
                <div className="l">{SOURCE_LABELS[f.source] ?? f.source} · {num(f.flows)} бр.</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {Number(paid?.total_eur) > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Разплатени средства като финансиращ орган</h2>
          <p style={{ margin: 0 }}>
            <strong>{money(paid.total_eur)}</strong> по {num(paid.flows)} гранта/субсидии.
          </p>
        </div>
      )}

      {supplierBanana && <BananaCard row={supplierBanana} roleLabel="като изпълнител" />}
      {buyerBanana && <BananaCard row={buyerBanana} roleLabel="като възложител" />}

      {graph.nodes.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Мрежа на свързаност</h2>
          <EntityGraph centerId={id} centerName={entity.name} nodes={graph.nodes} edges={graph.edges} />
          {links.length > 0 && (
            <details>
              <summary className="muted">Всички връзки като списък ({links.length})</summary>
              <div className="tablewrap">
                <table className="data">
                  <thead>
                    <tr><th>Субект</th><th>Връзка</th><th>Източник</th></tr>
                  </thead>
                  <tbody>
                    {links.map((l: any, i: number) => (
                      <tr key={i}>
                        <td>
                          <Link href={`/subekt/${l.other_id}`}>{l.name}</Link>
                          {l.eik && <span className="muted"> · ЕИК {l.eik}</span>}
                        </td>
                        <td>{l.role ?? l.link_type}</td>
                        <td>
                          {l.source === 'eop-consortium'
                            ? 'обединение в ЦАИС ЕОП'
                            : l.source_url
                              ? <a href={l.source_url} target="_blank" rel="noopener noreferrer">Търговски регистър ↗</a>
                              : l.source}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>
      )}

      {grants.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Еврофондове и субсидии</h2>
          <div className="tablewrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Източник</th>
                  <th>Описание</th>
                  <th>Финансиращ</th>
                  <th className="num">Изплатено</th>
                  <th>Документ</th>
                </tr>
              </thead>
              <tbody>
                {grants.map((g: any, i: number) => (
                  <tr key={i}>
                    <td><span className="tag">{g.source === 'isun' ? 'ИСУН' : g.source === 'dfz' ? 'ДФЗ' : g.source}</span></td>
                    <td>
                      {g.description ?? '—'}
                      {g.meta?.program && <div className="muted">{g.meta.program}</div>}
                      {g.meta?.obshtina && <div className="muted">общ. {g.meta.obshtina}, {g.meta.year} г.</div>}
                      {g.meta?.status && <div className="muted">{g.meta.status}</div>}
                    </td>
                    <td>{g.payer_id ? <Link href={`/subekt/${g.payer_id}`}>{g.payer_name}</Link> : '—'}</td>
                    <td className="num">{g.amount_eur ? money(g.amount_eur) : '—'}</td>
                    <td><a href={g.source_url} target="_blank" rel="noopener noreferrer">източник ↗</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {supplier && (
        <>
          <h2>Като изпълнител</h2>
          <div className="stats">
            <div className="stat">
              <div className="v">{money(supplier.summary.total_eur)}</div>
              <div className="l">получени по договори</div>
            </div>
            <div className="stat">
              <div className="v">{num(supplier.summary.contracts)}</div>
              <div className="l">договора</div>
            </div>
            <div className="stat">
              <div className="v">{num(supplier.summary.buyers)}</div>
              <div className="l">възложители</div>
            </div>
            <div className="stat">
              <div className="v">{pct(supplier.summary.single_bid_share)}</div>
              <div className="l">спечелени като единствен кандидат*</div>
            </div>
          </div>

          {supplier.byYear.length > 0 && (
            <div className="card">
              <h2 style={{ marginTop: 0 }}>По години</h2>
              <div className="tablewrap">
                <table className="data">
                  <thead>
                    <tr><th>Година</th><th className="num">Сума</th><th className="num">Договори</th></tr>
                  </thead>
                  <tbody>
                    {supplier.byYear.map((y: any) => (
                      <tr key={y.year}>
                        <td>{y.year}</td>
                        <td className="num">{money(y.total_eur)}</td>
                        <td className="num">{num(y.contracts)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {supplier.topBuyers.length > 0 && (
            <div className="card">
              <h2 style={{ marginTop: 0 }}>Основни възложители</h2>
              <div className="tablewrap">
                <table className="data">
                  <thead>
                    <tr><th>Възложител</th><th className="num">Сума</th><th className="num">Договори</th></tr>
                  </thead>
                  <tbody>
                    {supplier.topBuyers.map((b: any) => (
                      <tr key={b.id}>
                        <td><Link href={`/subekt/${b.id}`}>{b.name}</Link></td>
                        <td className="num">{money(b.total_eur)}</td>
                        <td className="num">{num(b.contracts)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {buyer && (
        <>
          <h2>Като възложител</h2>
          <div className="stats">
            <div className="stat">
              <div className="v">{money(buyer.summary.total_eur)}</div>
              <div className="l">възложени средства</div>
            </div>
            <div className="stat">
              <div className="v">{num(buyer.summary.contracts)}</div>
              <div className="l">договора</div>
            </div>
            <div className="stat">
              <div className="v">{num(buyer.summary.suppliers)}</div>
              <div className="l">различни изпълнители</div>
            </div>
            <div className="stat">
              <div className="v">{pct(buyer.top5Share)}</div>
              <div className="l">от парите отиват при топ 5 изпълнители*</div>
            </div>
          </div>

          {buyer.topSuppliers.length > 0 && (
            <div className="card">
              <h2 style={{ marginTop: 0 }}>Топ изпълнители на този възложител</h2>
              <div className="tablewrap">
                <table className="data">
                  <thead>
                    <tr><th>Изпълнител</th><th className="num">Сума</th><th className="num">Договори</th></tr>
                  </thead>
                  <tbody>
                    {buyer.topSuppliers.map((s: any) => (
                      <tr key={s.id}>
                        <td>
                          <Link href={`/subekt/${s.id}`}>{s.name}</Link>
                          {s.eik && <div className="muted">ЕИК {s.eik}</div>}
                        </td>
                        <td className="num">{money(s.total_eur)}</td>
                        <td className="num">{num(s.contracts)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Последни договори</h2>
        <div className="tablewrap">
          <table className="data">
            <thead>
              <tr>
                <th><SortHeader label="Дата" col="date" cur={sort} dir={dir} base={`/subekt/${id}`} /></th>
                <th>Предмет</th>
                <th>Страни</th>
                <th className="num"><SortHeader label="Стойност" col="amount" cur={sort} dir={dir} base={`/subekt/${id}`} /></th>
                <th className="num">Оферти</th>
                <th>Документ</th>
              </tr>
            </thead>
            <tbody>
              {contracts.map((c: any) => (
                <tr key={c.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{bgDate(c.contract_date)}</td>
                  <td>
                    {c.tender_name ?? c.subject ?? '—'}
                    {c.is_eu_funded && <div><span className="tag">ЕС финансиране</span></div>}
                  </td>
                  <td>
                    <Link href={`/subekt/${c.buyer_id}`}>{c.buyer_name}</Link>
                    {' → '}
                    {c.supplier_id ? (
                      <Link href={`/subekt/${c.supplier_id}`}>{c.supplier_name}</Link>
                    ) : '—'}
                  </td>
                  <td className="num">{c.amount_eur ? money(c.amount_eur) : '—'}</td>
                  <td className="num">{c.offers_count ?? '—'}</td>
                  <td>
                    <a href={c.source_url} target="_blank" rel="noopener noreferrer">ЦАИС ЕОП ↗</a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <p className="muted">
        * Изчислено от официалните данни на ЦАИС ЕОП. Показателите са статистика,
        не твърдение за нарушение — вижте <Link href="/metodologia">методологията</Link>.
      </p>
    </>
  );
}
