import Link from 'next/link';
import { notFound } from 'next/navigation';
import { municipalityProfile } from '@/lib/queries';
import { money, num } from '@/lib/format';
import { BananaScale } from '@/app/banana';

export const dynamic = 'force-dynamic';

const OBLAST: Record<string, string> = {
  BLG: 'Благоевград', BGS: 'Бургас', VAR: 'Варна', VTR: 'Велико Търново',
  VID: 'Видин', VRC: 'Враца', GAB: 'Габрово', DOB: 'Добрич', KRZ: 'Кърджали',
  KNL: 'Кюстендил', LOV: 'Ловеч', MON: 'Монтана', PAZ: 'Пазарджик', PER: 'Перник',
  PVN: 'Плевен', PDV: 'Пловдив', RAZ: 'Разград', RSE: 'Русе', SLS: 'Силистра',
  SLV: 'Сливен', SML: 'Смолян', SOF: 'София (столица)', SFO: 'София област',
  SZR: 'Стара Загора', TGV: 'Търговище', HKV: 'Хасково', SHU: 'Шумен', JAM: 'Ямбол',
};

export default async function ObshtinaPage({ params }: { params: Promise<{ nuts4: string }> }) {
  const { nuts4 } = await params;
  const data = await municipalityProfile(nuts4);
  if (!data) notFound();
  const { mun, buyers, topSuppliers, byYear, totals, finances, subsidies, topSubsidized } = data;
  const mainBanana = buyers.find((b: any) => b.banana != null);
  const latestFin: any = finances[0];

  return (
    <>
      <h1>Община {mun.name}</h1>
      <p className="sub">
        {OBLAST[mun.nuts3 as string] ? `Област ${OBLAST[mun.nuts3 as string]} · ` : ''}
        обществени поръчки на общинската администрация от ЦАИС ЕОП ·{' '}
        <Link href="/karta">← обратно към картата</Link>
      </p>

      <div className="stats">
        <div className="stat"><div className="v">{money(totals.total_eur)}</div><div className="l">възложени средства (2020–днес)</div></div>
        <div className="stat"><div className="v">{num(totals.contracts)}</div><div className="l">договора</div></div>
        <div className="stat"><div className="v">{num(totals.suppliers)}</div><div className="l">различни изпълнители</div></div>
        <div className="stat">
          <div className="v">
            {mainBanana ? <>{Math.round(Number(mainBanana.banana) * 100)}% <BananaScale score={Number(mainBanana.banana)} /></> : '—'}
          </div>
          <div className="l">банан-индекс на общината</div>
        </div>
      </div>

      {latestFin && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Финансово здраве (Министерство на финансите)</h2>
          <div className="stats">
            <div className="stat">
              <div className="v">{money(latestFin.arrears_eur)}</div>
              <div className="l">просрочени задължения ({latestFin.period})</div>
            </div>
            <div className="stat">
              <div className="v">{money(latestFin.liabilities_eur)}</div>
              <div className="l">задължения за разходи</div>
            </div>
            <div className="stat">
              <div className="v">{money(latestFin.commitments_eur)}</div>
              <div className="l">поети ангажименти</div>
            </div>
          </div>
          <details>
            <summary className="muted">История по тримесечия</summary>
            <div className="tablewrap">
              <table className="data">
                <thead>
                  <tr><th>Период</th><th className="num">Просрочени</th><th className="num">Задължения</th><th className="num">Ангажименти</th></tr>
                </thead>
                <tbody>
                  {finances.map((f: any) => (
                    <tr key={f.period}>
                      <td>{f.period}</td>
                      <td className="num">{money(f.arrears_eur)}</td>
                      <td className="num">{money(f.liabilities_eur)}</td>
                      <td className="num">{money(f.commitments_eur)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          <p className="muted" style={{ marginBottom: 0 }}>
            Източник: <a href={latestFin.source_url} target="_blank" rel="noopener noreferrer">
            „Финансови показатели за общините", МФ (data.egov.bg, CC0) ↗</a>. Суми в евро
            (лв. по фиксиран курс 1,95583).
          </p>
        </div>
      )}

      {topSuppliers.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>
            Кой печели парите на общината{' '}
            <Link href={`/obshtina/${mun.nuts4}/vsichki`} style={{ fontSize: '0.85rem', fontWeight: 400 }}>
              всички {num(totals.suppliers)} изпълнители с банани →
            </Link>
          </h2>
          <div className="tablewrap">
            <table className="data">
              <thead>
                <tr><th>Изпълнител</th><th className="num">Сума</th><th className="num">Договори</th><th style={{ width: '22%' }} /></tr>
              </thead>
              <tbody>
                {topSuppliers.map((s: any) => {
                  const max = Number(topSuppliers[0].total_eur);
                  return (
                    <tr key={s.id}>
                      <td>
                        <Link href={`/subekt/${s.id}`}>{s.name}</Link>
                        {s.eik && <div className="muted">ЕИК {s.eik}</div>}
                      </td>
                      <td className="num">{money(s.total_eur)}</td>
                      <td className="num">{num(s.contracts)}</td>
                      <td>
                        <div className="bar-track">
                          <div className="bar-fill" style={{ width: `${max ? Math.max(2, (Number(s.total_eur) / max) * 100) : 0}%` }} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {byYear.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>По години</h2>
          <div className="tablewrap">
            <table className="data">
              <thead><tr><th>Година</th><th className="num">Сума</th><th className="num">Договори</th></tr></thead>
              <tbody>
                {byYear.map((y: any) => (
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

      {subsidies.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Земеделски субсидии в общината (ДФЗ)</h2>
          <div className="stats">
            {subsidies.map((s: any) => (
              <div className="stat" key={s.year}>
                <div className="v">{money(s.total_eur)}</div>
                <div className="l">финансова {s.year} г. · {num(s.beneficiaries)} бенефициенти</div>
              </div>
            ))}
          </div>
          {topSubsidized.length > 0 && (
            <div className="tablewrap">
              <table className="data">
                <thead><tr><th>Топ бенефициенти</th><th className="num">Общо</th></tr></thead>
                <tbody>
                  {topSubsidized.map((t: any) => (
                    <tr key={t.id}>
                      <td><Link href={`/subekt/${t.id}`}>{t.name}</Link></td>
                      <td className="num">{money(t.total_eur)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted" style={{ marginBottom: 0 }}>
            Източник: <a href={subsidies[0].source_url} target="_blank" rel="noopener noreferrer">СЕУ на ДФ „Земеделие" ↗</a>
            {' · '}
            <Link href={`/obshtina/${mun.nuts4}/vsichki?vid=subsidii`}>всички субсидианти →</Link>
          </p>
        </div>
      )}

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Възложители в общината</h2>
        <div className="tablewrap">
          <table className="data">
            <thead><tr><th>Възложител</th><th className="num">Сума</th><th className="num">Договори</th><th className="num">🍌</th></tr></thead>
            <tbody>
              {buyers.map((b: any) => (
                <tr key={b.id}>
                  <td><Link href={`/subekt/${b.id}`}>{b.name}</Link></td>
                  <td className="num">{money(b.total_eur)}</td>
                  <td className="num">{num(b.contracts)}</td>
                  <td className="num">{b.banana != null ? Math.round(Number(b.banana) * 100) + '%' : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>
          Засега тук са възложителите с име „Община {mun.name}" — общинските
          предприятия, училища и болници ще бъдат добавени при свързването с
          Търговския регистър (Фаза 4).
        </p>
      </div>
    </>
  );
}
