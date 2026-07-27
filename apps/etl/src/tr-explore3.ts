/** Изследване на справка „Актуално състояние" в ЕПЗЕУ за дадено ЕИК. */
import { chromium } from 'playwright';

const EIK = process.argv[2] ?? '131468980';

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ locale: 'bg-BG' });
  const page = await context.newPage();
  const apiCalls: string[] = [];
  page.on('response', async (resp) => {
    const url = resp.url();
    if (/Api\//i.test(url) && !/nomenclatures|openid|labels|Languages/i.test(url)) {
      let preview = '';
      try { preview = (await resp.text()).slice(0, 500); } catch {}
      apiCalls.push(`${resp.status()} ${url}\n    ${preview.replace(/\s+/g, ' ')}`);
    }
  });
  await page.goto('https://portal.registryagency.bg/CR/Reports/ActiveCondition', {
    waitUntil: 'networkidle', timeout: 120_000,
  });
  await page.waitForTimeout(4000);
  console.log('url now:', page.url());
  // поле за търсене
  const inputs = await page.locator('input:visible').all();
  console.log('visible inputs:', inputs.length);
  for (const inp of inputs) {
    console.log('  input:', await inp.getAttribute('id'), await inp.getAttribute('placeholder'), await inp.getAttribute('name'));
  }
  page.on('request', (req) => {
    if (/Api\//i.test(req.url()) && !/nomenclatures|labels|Languages/i.test(req.url())) {
      const auth = req.headers()['authorization'];
      console.log('REQ:', req.method(), req.url().slice(0, 160), auth ? `auth: ${auth.slice(0, 40)}...` : '(no auth)');
    }
  });
  // cookie банерът прихваща кликовете — приемаме го първо
  const cookieBtn = page.locator('button, a').filter({ hasText: /^Приеми$/ }).first();
  if (await cookieBtn.isVisible().catch(() => false)) {
    await cookieBtn.click();
    await page.waitForTimeout(1000);
  }
  await page.fill('#searchCriteria_uic', EIK);
  // задължителното поле „състояние към дата" — инпутът с GUID id
  const dateInput = page.locator('input:visible').nth(2);
  await dateInput.fill('11.07.2026').catch(async () => {
    await dateInput.pressSequentially('11.07.2026');
  });
  await page.keyboard.press('Escape'); // затваряме календара
  await page.waitForTimeout(500);
  const btn = page.getByRole('button', { name: 'Търси', exact: true });
  await btn.click();
  await page.waitForTimeout(12_000);
  console.log('=== RESULT TEXT (фрагмент около резултата) ===');
  const body = ((await page.textContent('body')) ?? '').replace(/\s+/g, ' ');
  const idx = body.indexOf('Актуално състояние');
  console.log(body.slice(Math.max(0, idx), idx + 2500));
  console.log('=== API ===');
  apiCalls.slice(0, 12).forEach((c) => console.log(c, '\n'));
} finally {
  await browser.close();
}
