// Wpłaty 0.28.0: „Za miesiąc”, okres rozliczony, daty przeszłe i przyszłe, BLIK i FV, liczniki podatkowe, wyciąg Erste.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { kluczeDuplikatow, odczytajWyciag } from '../js/banki.js';
import { DOMYSLNE_USTAWIENIA } from '../js/config.js';
import { dekoduj } from '../js/csv.js';
import { zyskZakresu } from '../js/koszty.js';
import { daneDoDnia, klientNaFV, wplataReczna, wplatyDoOznaczeniaFV } from '../js/dane.js';
import { naleznosciNajmu } from '../js/okresy.js';
import { grupaWplaty } from '../js/podatek.js';
import { kartoteka, rozbicieSalda, rozliczKlienta } from '../js/rozliczenia.js';
import { fakturyKlientow, limityVat, porownanieLat, przychodFV, przychodMiesiecznie } from '../js/statystyki.js';
import { walidujDaneWplaty, walidujGotowke } from '../js/walidacja.js';

const O = { dataStart: '2026-01-01', dzis: '2026-12-28', rozliczoneDo: '2026-09-30' };
const NAJEM = { id: 'n1', unit_id: 'u1', start_on: '2026-01-01', end_on: null, billing_day: 20, period_months: 1 };
const NALEZNOSCI = naleznosciNajmu(NAJEM, { stawki: [{ valid_from: '2026-01-01', amount_gr: 20000 }], ...O }).map((n) => ({ ...n, kod: 'G-01' }));
const wplata = (booked_on, extra = {}) => ({ id: booked_on, booked_on, amount_gr: 20000, kind: 'czynsz', method: 'przelew', created_at: '', ...extra });
const PAZ = wplata('2026-10-18');
const LIS = wplata('2026-11-18');
const GRU = wplata('2026-12-18');

/** Saldo i zaległość; sprawdza przy okazji, że kartoteka i rozbicie salda dają tę samą kwotę. */
function licz(wplaty, o = O) {
  const r = rozliczKlienta({ naleznosci: NALEZNOSCI, wplaty, ...o });
  assert.equal(kartoteka({ pozycje: r.pozycje, wplaty, ...o }).at(-1).saldoGr, r.saldoGr, 'kartoteka = saldo');
  assert.equal(rozbicieSalda({ pozycje: r.pozycje, wplaty, ...o }).saldoGr, r.saldoGr, 'rozbicie = saldo');
  return [r.saldoGr, r.zalegloscGr];
}

test('okres rozliczony: wpłata z 28.09 za październik liczy się dopiero z „Za miesiąc”', () => {
  assert.deepEqual(licz([wplata('2026-09-28'), LIS, GRU]), [-20000, 20000]);
  assert.deepEqual(licz([wplata('2026-09-28', { for_month: '2026-10-01' }), LIS, GRU]), [0, 0]);
});

test('okres rozliczony: późna wpłata za wrzesień nie robi nadpłaty', () => {
  const wPaz = wplata('2026-10-14');
  assert.deepEqual(licz([wPaz, PAZ, LIS, GRU]), [20000, 0]);
  assert.deepEqual(licz([{ ...wPaz, for_month: '2026-09-01' }, PAZ, LIS, GRU]), [0, 0]);
});

test('data w przyszłości: do salda wchodzi dopiero w swoim dniu', () => {
  const plan = wplata('2027-01-05');
  assert.deepEqual(licz([PAZ, LIS, plan]), [-20000, 20000]);
  assert.deepEqual(licz([PAZ, LIS, plan], { ...O, dzis: '2027-01-05' }), [0, 0]);
});

test('„Za miesiąc” pokrywa najpierw wskazany miesiąc, nadwyżka – od najstarszej należności', () => {
  const r = rozliczKlienta({ naleznosci: NALEZNOSCI, wplaty: [wplata('2026-12-01', { amount_gr: 30000, for_month: '2026-12-01' })], ...O });
  const zaplacono = Object.fromEntries(r.pozycje.map((p) => [p.poczatek.slice(0, 7), p.zaplaconoGr]));
  assert.deepEqual([zaplacono['2026-10'], zaplacono['2026-11'], zaplacono['2026-12']], [10000, 0, 20000]);
});

test('wpłata sprzed startu danych nie zmienia salda (jest w saldzie otwarcia)', () => {
  assert.deepEqual(licz([wplata('2025-11-05'), PAZ, LIS, GRU]), [0, 0]);
  const bez = { ...O, rozliczoneDo: null };
  const wszystkie = Array.from({ length: 12 }, (_, i) => wplata(`2026-${String(i + 1).padStart(2, '0')}-18`));
  assert.deepEqual(licz([wplata('2025-11-05'), ...wszystkie], bez), [0, 0]);
});

test('walidacja: dowolna data przeszła i przyszła, literówka w roku odrzucona', () => {
  const k = { klienci: new Map([['k1', {}]]), konta: new Map([['b1', {}]]), dzis: O.dzis };
  const w = { client_id: 'k1', amount_gr: '200', method: 'gotowka', kind: 'czynsz' };
  for (const d of ['2025-11-05', '2026-12-28', '2027-06-01']) assert.deepEqual(walidujGotowke({ ...w, booked_on: d }, k).bledy, {}, d);
  for (const d of ['0206-11-05', '2206-11-05']) assert.ok(walidujGotowke({ ...w, booked_on: d }, k).bledy.booked_on, d);
});

test('walidacja: BLIK wymaga konta, FV nie; „Za miesiąc” tylko dla czynszu', () => {
  const k = { klienci: new Map([['k1', {}]]), konta: new Map([['b1', {}]]), dzis: O.dzis };
  const w = { client_id: 'k1', amount_gr: '590,40', booked_on: '2026-12-10', kind: 'czynsz', for_month: '2026-12-01' };
  assert.ok(walidujGotowke({ ...w, method: 'blik' }, k).bledy.bank_account_id);
  const blik = walidujGotowke({ ...w, method: 'blik', bank_account_id: 'b1' }, k);
  assert.deepEqual([blik.bledy, blik.wiersz.method, blik.wiersz.for_month], [{}, 'blik', '2026-12-01']);
  const fv = walidujGotowke({ ...w, method: 'fv', title: 'FS 85/MAG/2026' }, k);
  assert.deepEqual([fv.bledy, fv.wiersz.amount_gr, fv.wiersz.bank_account_id, fv.wiersz.title], [{}, 59040, null, 'FS 85/MAG/2026']);
  assert.equal(walidujGotowke({ ...w, method: 'fv', kind: 'przychod_inny' }, k).wiersz.for_month, null);
  assert.equal(walidujDaneWplaty({ ...w, method: 'gotowka' }, { dzis: O.dzis, zwrot: true }).wiersz.amount_gr, -59040);
});

test('ryczałt i limit VAT: BLIK liczy się do konta, FV nigdzie', () => {
  const konta = [{ id: 'm', bank: 'millennium' }, { id: 'p', bank: 'pko' }];
  const bank = new Map(konta.map((k) => [k.id, k.bank]));
  assert.equal(grupaWplaty({ method: 'blik', bank_account_id: 'm' }, bank), 'millennium');
  assert.equal(grupaWplaty({ method: 'blik', bank_account_id: 'p' }, bank), 'pozostale');
  assert.equal(grupaWplaty({ method: 'fv', bank_account_id: 'p' }, bank), null);
  const payments = [wplata('2026-12-01', { bank_account_id: 'p' }), wplata('2026-12-02', { bank_account_id: 'p', method: 'blik' }),
    wplata('2026-12-03', { bank_account_id: 'p', method: 'fv' }), wplata('2026-12-04', { method: 'gotowka' })];
  const limity = limityVat({ payments, bank_accounts: konta }, { rok: 2026, dzis: O.dzis, limitGr: 24000000 });
  assert.equal(limity.find((l) => l.id === 'pozostale').sumaGr, 40000);
  const [m] = przychodMiesiecznie(payments, '2026-12-01', '2026-12-31');
  assert.deepEqual([m.wplynelo, m.gotowka, m.fv], [80000, 20000, 20000]);
});

test('klient na FV i starsze wpłaty do oznaczenia; zaplanowane poza przychodem', () => {
  const fv = { pay_method: 'fv', end_on: null };
  assert.equal(klientNaFV([fv], O.dzis), true);
  assert.equal(klientNaFV([fv, { pay_method: 'przelew', end_on: null }], O.dzis), false);
  assert.equal(klientNaFV([fv, { pay_method: 'przelew', end_on: '2026-05-31' }], O.dzis), true, 'liczą się trwające najmy');
  assert.equal(klientNaFV([], O.dzis), false);
  const dane = { bank_accounts: [{ id: 'e', invoices: true }], payments: [
    wplata('2026-10-01', { id: 'a', client_id: 'kFV' }), wplata('2026-10-02', { id: 'b', client_id: 'kFV', method: 'fv' }),
    wplata('2026-10-03', { id: 'c', client_id: 'kP' }), wplata('2026-10-04', { id: 'd', client_id: null, bank_account_id: 'e' }),
    wplata('2026-10-05', { id: 'e', client_id: 'kFV', kind: 'pominieta' })] };
  const najmy = new Map([['kFV', [fv]], ['kP', [{ pay_method: 'przelew', end_on: null }]]]);
  assert.deepEqual(wplatyDoOznaczeniaFV(dane, najmy, O.dzis).map((w) => w.id), ['a', 'd']);
  const zPlanem = { payments: [PAZ, wplata('2027-01-05')] };
  assert.deepEqual(daneDoDnia(zPlanem, O.dzis).payments, [PAZ]);
  assert.equal(daneDoDnia({ ...dane }, O.dzis).payments.length, 5);
});

test('wpłata wpisana ręcznie: także BLIK i FV; z wyciągu i z kaucji – nie', () => {
  assert.equal(wplataReczna({ method: 'blik' }), true);
  assert.equal(wplataReczna({ method: 'fv' }), true);
  assert.equal(wplataReczna({ method: 'fv', dedup_key: 'x' }), false);
  assert.equal(wplataReczna({ method: 'kaucja' }), false);
});

test('wyciąg Erste: bez nagłówków, numer konta z 1. wiersza, przelew własny, ELIXIR usunięty, wypływ', async () => {
  const tekst = dekoduj(await readFile(new URL('./pliki/erste_przyklad.csv', import.meta.url)));
  const o = odczytajWyciag(tekst);
  assert.deepEqual([o.bank, o.rachunek, o.wiersze.length], ['erste', '12191010480000000000000001', 6]);
  assert.ok(o.wiersze.every((w) => !w.blad));
  const [alfa, jan, wlasny, beta] = o.wiersze;
  assert.deepEqual([alfa.data, alfa.kwotaGr, alfa.rachunekNadawcy], ['2026-12-10', 102500, '61109010140000071219812874']);
  assert.equal(alfa.kontrahent, 'ALFA TEST SP. Z O.O. S.K. UL. PRZYKŁADOWA 1/3 00-001 WARSZAWA');
  assert.equal(jan.wlasny, undefined);
  assert.deepEqual([wlasny.wlasny, wlasny.kwotaGr], [true, 352]);
  assert.match(beta.tytul, /67\/MAG\/2026/);
  assert.equal(o.wiersze[5].kwotaGr, -129942);
  assert.equal(new Set(kluczeDuplikatow('b1', o.wiersze)).size, 6, 'dwie identyczne wpłaty to dwie wpłaty');
});

test('raporty: faktury osobno od najmu – suma się zgadza, ryczałt tylko od najmu', () => {
  const payments = [wplata('2026-11-10', { client_id: 'a', bank_account_id: 'p' }),
    wplata('2026-11-11', { client_id: 'b', method: 'fv', amount_gr: 59040 }), wplata('2026-12-11', { client_id: 'b', method: 'fv', amount_gr: 59040 }),
    wplata('2026-12-12', { client_id: null, method: 'fv', amount_gr: 10000 }), wplata('2026-12-13', { method: 'fv', kind: 'pominieta' })];
  assert.equal(przychodFV(payments, '2026-12-01', '2026-12-31'), 69040);
  assert.deepEqual(fakturyKlientow(payments, '2026-01-01', '2026-12-31'),
    [{ klientId: 'b', liczba: 2, kwotaGr: 118080 }, { klientId: null, liczba: 1, kwotaGr: 10000 }]);
  const dane = { payments, bank_accounts: [{ id: 'p', bank: 'pko' }], expenses: [], tax_payments: [], units: [], rentals: [] };
  const z = zyskZakresu(dane, { od: '2026-01-01', do: '2026-12-31', ustawienia: DOMYSLNE_USTAWIENIA });
  assert.deepEqual([z.przychodGr, z.fvGr, z.przychodGr - z.fvGr], [148080, 128080, 20000]);
  assert.equal(z.ryczaltGr, 1700, '8,5% tylko od 200 zł z najmu');
  assert.equal(z.zyskGr, 148080 - 1700);
  const [rok] = porownanieLat(dane, new Map(), { lata: [2026], dzis: O.dzis });
  assert.deepEqual([rok.przychodGr, rok.fvGr], [148080, 128080]);
});
