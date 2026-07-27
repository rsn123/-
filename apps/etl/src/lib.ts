/** Помощни функции за нормализация и парсване на ЕОП данните. */

/* JS \b не работи с кирилица, затова правните форми се махат като отделни думи. */
const LEGAL_TOKENS = new Set(['еоод', 'оод', 'еад', 'ад', 'ет', 'дзд', 'дззд', 'кда', 'кд', 'сд']);

/** Нормализирано име за дедупликация и търсене: долен регистър, без правна форма и пунктуация. */
export function normalizeName(name: string): string {
  const words = name
    .toLowerCase()
    .replace(/[^a-zа-я0-9]+/giu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const meaningful = words.filter((w) => !LEGAL_TOKENS.has(w));
  return (meaningful.length ? meaningful : words).join(' ');
}

/** "2791393,94" → 2791393.94; връща null при празно/невалидно. */
export function parseBgNumber(v: unknown): number | null {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s.replace(/\s/g, '').replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** "07.05.2026" или ISO → "2026-05-07"; null при липса. */
export function parseBgDate(v: unknown): string | null {
  if (!v) return null;
  const s = String(v).trim();
  const dm = s.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  if (dm) return `${dm[3]}-${dm[2]}-${dm[1]}`;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[0];
  return null;
}

/** Фиксиран курс лев/евро (валутен борд, после официален курс при приемане на еврото). */
const BGN_PER_EUR = 1.95583;

export function toEur(amount: number | null, currency: string | null): number | null {
  if (amount == null) return null;
  const cur = (currency ?? '').toUpperCase();
  if (cur === 'EUR') return round2(amount);
  if (cur === 'BGN' || cur === 'ЛВ' || cur === '') return round2(amount / BGN_PER_EUR);
  return null; // други валути — без конверсия, показва се оригиналът
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function yesNo(v: unknown): boolean {
  return String(v ?? '').trim().toLowerCase() === 'да';
}

/** Възложител „ОБЩИНА ХАСКОВО" → „Хасково"; null ако не е община. */
export function municipalityFromBuyerName(name: string): string | null {
  const m = name.trim().match(/^община\s+(.{2,40})$/i);
  if (!m) return null;
  const raw = m[1].trim().replace(/\s+/g, ' ');
  // Заглавен регистър: „ДОЛНА БАНЯ" → „Долна баня"
  const lower = raw.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function dayRange(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(from + 'T00:00:00Z');
  const end = new Date(to + 'T00:00:00Z');
  while (d <= end) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}
