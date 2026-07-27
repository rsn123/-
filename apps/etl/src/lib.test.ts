import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeName,
  parseBgNumber,
  parseBgDate,
  toEur,
  yesNo,
  municipalityFromBuyerName,
  dayRange,
} from './lib.ts';

test('normalizeName маха правна форма и пунктуация', () => {
  assert.equal(normalizeName('„А1 България" ЕАД'), 'а1 българия');
  assert.equal(normalizeName('СТРОЙ-КОМЕРС ООД'), 'строй комерс');
  assert.equal(normalizeName('ЕТ "Иван Иванов - 91"'), 'иван иванов 91');
});

test('parseBgNumber парсва десетична запетая', () => {
  assert.equal(parseBgNumber('2791393,94'), 2791393.94);
  assert.equal(parseBgNumber('0,00'), 0);
  assert.equal(parseBgNumber('1.234.567,89'), 1234567.89);
  assert.equal(parseBgNumber(''), null);
  assert.equal(parseBgNumber(null), null);
  assert.equal(parseBgNumber('n/a'), null);
});

test('parseBgDate приема бг и ISO формат', () => {
  assert.equal(parseBgDate('07.05.2026'), '2026-05-07');
  assert.equal(parseBgDate('2026-07-09T05:18:12'), '2026-07-09');
  assert.equal(parseBgDate(null), null);
  assert.equal(parseBgDate('скоро'), null);
});

test('toEur конвертира лева по фиксиран курс', () => {
  assert.equal(toEur(195.58, 'BGN'), 100);
  assert.equal(toEur(100, 'EUR'), 100);
  assert.equal(toEur(100, 'USD'), null);
  assert.equal(toEur(null, 'EUR'), null);
});

test('yesNo', () => {
  assert.equal(yesNo('Да'), true);
  assert.equal(yesNo('Не'), false);
  assert.equal(yesNo(null), false);
});

test('municipalityFromBuyerName', () => {
  assert.equal(municipalityFromBuyerName('ОБЩИНА ХАСКОВО'), 'Хасково');
  assert.equal(municipalityFromBuyerName('Община Долна баня'), 'Долна баня');
  assert.equal(municipalityFromBuyerName('МИНИСТЕРСТВО НА КУЛТУРАТА'), null);
});

test('dayRange включва двата края', () => {
  assert.deepEqual(dayRange('2026-02-27', '2026-03-01'), ['2026-02-27', '2026-02-28', '2026-03-01']);
});
