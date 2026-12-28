// Rozliczenia (5.3–5.4): wpłaty pokrywają należności od najstarszej, saldo, zaległość, dłużnicy.
// Czyste funkcje. Wynik dla wszystkich klientów liczony raz na dany stan danych (pamięć podręczna).

import { wszystkieNaleznosci } from './okresy.js';
import { roznicaDni } from './utils.js';

const miesiac = (data) => data.slice(0, 7);

/** Należności klienta (albo wskazanego najmu), których okres obejmuje miesiąc „Za miesiąc” wpłaty. */
const zaMiesiac = (pozycje, w) => pozycje.filter((p) => !p.otwarcie && miesiac(p.poczatek) <= miesiac(w.for_month)
  && miesiac(p.koniec) >= miesiac(w.for_month) && (!w.rental_id || p.najemId === w.rental_id));

/**
 * Czy wpłata wchodzi do salda klienta (0.28.0) – jedna reguła dla rozliczenia, kartoteki i rozbicia salda:
 *  - data w przyszłości → jeszcze nie (wpłata zaplanowana),
 *  - „Za miesiąc” (for_month) → decyduje ten miesiąc, a nie data przelewu: za okres rozliczony nie wchodzi (nie robi
 *    nadpłaty), za późniejszy wchodzi, nawet gdy pieniądze przyszły przed „Rozliczone do”,
 *  - bez „Za miesiąc” → decyduje data: po „Rozliczone do” i nie wcześniej niż start danych.
 * @param {object} w wpłata
 * @param {{ pozycje?: Array, rozliczoneDo?: string|null, dataStart?: string|null, dzis: string }} o
 */
export function wplataLiczySie(w, { pozycje = [], rozliczoneDo = null, dataStart = null, dzis }) {
  if (w.booked_on > dzis) return false;
  if (w.for_month) {
    const okresy = zaMiesiac(pozycje, w);
    if (okresy.length) return !okresy.every((p) => p.rozliczone);
    return (rozliczoneDo == null || miesiac(w.for_month) > miesiac(rozliczoneDo))
      && (dataStart == null || miesiac(w.for_month) >= miesiac(dataStart));
  }
  return (rozliczoneDo == null || w.booked_on > rozliczoneDo) && (dataStart == null || w.booked_on >= dataStart);
}

/**
 * Rozliczenie jednego klienta.
 * @param {object} k
 * @param {Array} k.naleznosci należności jego najmów (okresy.naleznosciNajmu), z polem kod (numer jednostki)
 * @param {Array} k.wplaty wpłaty kind = 'czynsz' tego klienta; rental_id = wpłata przypisana ręcznie do jednostki
 *   (najpierw pokrywa należności tego najmu od najstarszej, reszta – pozostałe jak zwykle); for_month = „Za miesiąc”
 *   (najpierw należność tego miesiąca, reszta jak zwykle). Które wpłaty wchodzą do salda – wplataLiczySie
 * @param {number} k.saldoOtwarcia clients.opening_balance_gr (ujemne = zaległość)
 * @param {string} k.dataStart, k.dzis RRRR-MM-DD
 * @param {number} k.tolerancja dni (settings.tolerance_days)
 * @param {string|null} k.rozliczoneDo settings.settled_through (0.26.0): wszystko do tego dnia uznane za rozliczone –
 *   należności z terminem do tego dnia są opłacone (rozliczone: true), wpłaty za ten okres i saldo otwarcia
 *   (gdy rozliczoneDo ≥ dataStart) nie wchodzą do rozliczenia. Przychód kasowy (Raporty, ryczałt) liczy wpłaty jak dotąd.
 */
export function rozliczKlienta({ naleznosci, wplaty, saldoOtwarcia = 0, dataStart, dzis, tolerancja = 0, rozliczoneDo = null }) {
  const rozliczona = (n) => rozliczoneDo != null && n.termin <= rozliczoneDo;
  const pozycje = naleznosci.map((n) => (rozliczona(n)
    ? { ...n, zaplaconoGr: n.kwotaGr, zaplaconoDnia: n.termin, rozliczone: true }
    : { ...n, zaplaconoGr: 0, zaplaconoDnia: null }));
  if (rozliczoneDo != null && rozliczoneDo >= dataStart) saldoOtwarcia = 0;
  if (saldoOtwarcia < 0) {
    pozycje.push({ otwarcie: true, termin: dataStart, poczatek: dataStart, koniec: dataStart, kod: '',
      kwotaGr: -saldoOtwarcia, zaplaconoGr: 0, zaplaconoDnia: null });
  }
  // Saldo otwarcia przed należnościami z tym samym terminem; potem termin, numer jednostki.
  pozycje.sort((a, b) => a.termin.localeCompare(b.termin) || (b.otwarcie ? 1 : 0) - (a.otwarcie ? 1 : 0)
    || String(a.kod).localeCompare(String(b.kod), 'pl', { numeric: true }));

  const ruchy = wplaty.filter((w) => wplataLiczySie(w, { pozycje, rozliczoneDo, dataStart, dzis }))
    .sort((a, b) => a.booked_on.localeCompare(b.booked_on) || String(a.created_at).localeCompare(String(b.created_at)))
    .map((w) => ({ data: w.booked_on, kwota: w.amount_gr, najemId: w.rental_id ?? null,
      okres: w.for_month ? new Set(zaMiesiac(pozycje, w)) : null }));
  if (saldoOtwarcia > 0) ruchy.unshift({ data: dataStart, kwota: saldoOtwarcia });

  let nadwyzka = 0;   // wpłacone, a jeszcze niczego nie pokrywa (brak dalszych należności)
  for (const r of ruchy) {
    if (r.kwota >= 0) {
      let zostalo = r.kwota;
      // Najpierw wskazany miesiąc, potem wskazana jednostka, potem reszta – w każdej grupie od najstarszej.
      const grupa = (p) => (r.okres?.has(p) ? 0 : r.najemId && p.najemId === r.najemId ? 1 : 2);
      const kolejnosc = r.okres?.size || r.najemId ? [0, 1, 2].flatMap((g) => pozycje.filter((p) => grupa(p) === g)) : pozycje;
      for (const p of kolejnosc) {
        if (!zostalo) break;
        const brak = p.kwotaGr - p.zaplaconoGr;
        if (brak <= 0) continue;
        const ile = Math.min(brak, zostalo);
        p.zaplaconoGr += ile;
        zostalo -= ile;
        if (p.zaplaconoGr === p.kwotaGr) p.zaplaconoDnia = r.data;
      }
      nadwyzka += zostalo;
    } else {
      // Zwrot nadpłaty: najpierw z nadwyżki, potem zdejmuje pokrycie od najnowszej pokrytej należności.
      let zdjac = -r.kwota;
      const zNadwyzki = Math.min(nadwyzka, zdjac);
      nadwyzka -= zNadwyzki;
      zdjac -= zNadwyzki;
      for (let i = pozycje.length - 1; i >= 0 && zdjac > 0; i--) {
        const p = pozycje[i];
        const ile = Math.min(p.zaplaconoGr, zdjac);
        p.zaplaconoGr -= ile;
        zdjac -= ile;
        if (ile) p.zaplaconoDnia = null;
      }
    }
  }

  for (const p of pozycje) {
    if (p.zaplaconoGr >= p.kwotaGr) p.status = 'oplacona';
    else if (p.termin > dzis) p.status = 'przyszla';
    else p.status = p.zaplaconoGr ? 'czesciowo' : 'nieoplacona';
  }

  const sumaWplat = ruchy.reduce((s, r) => s + r.kwota, 0);
  const wymagalne = pozycje.filter((p) => p.termin <= dzis && !p.rozliczone);
  const saldoGr = sumaWplat - wymagalne.reduce((s, p) => s + p.kwotaGr, 0);
  const zalegle = pozycje.filter((p) => p.termin < dzis && p.zaplaconoGr < p.kwotaGr);
  const zalegloscGr = zalegle.reduce((s, p) => s + p.kwotaGr - p.zaplaconoGr, 0);
  const dniPoTerminie = zalegle.length ? roznicaDni(zalegle[0].termin, dzis) : 0;

  // Opłacone do: koniec ostatniego okresu pokrytego w całości, licząc od początku najmu bez przerw.
  const oplaconeDo = new Map();
  const przerwane = new Set();
  for (const p of pozycje) {
    if (p.otwarcie || przerwane.has(p.najemId)) continue;
    if (p.zaplaconoGr === p.kwotaGr) oplaconeDo.set(p.najemId, p.koniec);
    else przerwane.add(p.najemId);
  }

  return {
    pozycje,
    saldoGr,
    zalegloscGr,
    dniPoTerminie,
    dluznik: zalegloscGr > 0 && dniPoTerminie > tolerancja,
    oplaconeDo,
    ostatniaWplata: wplaty.reduce((m, w) => (w.amount_gr > 0 && w.booked_on <= dzis && (!m || w.booked_on > m) ? w.booked_on : m), null),
  };
}

const pamiec = new WeakMap();

/**
 * Rozliczenia wszystkich klientów: Map(clientId → wynik rozliczKlienta).
 * Liczone raz dla danego obiektu danych (state.dane podmienia się przy każdej zmianie).
 */
export function rozliczenia(dane, { dataStart, dzis, tolerancja = 0, rozliczoneDo = null }) {
  const klucz = `${dataStart}|${dzis}|${tolerancja}|${rozliczoneDo}`;
  const zapisane = pamiec.get(dane);
  if (zapisane?.klucz === klucz) return zapisane.wynik;

  const umowy = new Map(dane.contracts.map((u) => [u.id, u]));
  const najmy = new Map(dane.rentals.map((n) => [n.id, n]));
  const kody = new Map(dane.units.map((j) => [j.id, j.code]));
  const naleznosci = new Map();
  for (const n of wszystkieNaleznosci(dane, { dataStart, dzis })) {
    const klientId = umowy.get(najmy.get(n.najemId)?.contract_id)?.client_id;
    if (!klientId) continue;
    if (!naleznosci.has(klientId)) naleznosci.set(klientId, []);
    naleznosci.get(klientId).push({ ...n, kod: kody.get(n.jednostkaId) ?? '' });
  }
  const wplaty = new Map();
  for (const w of dane.payments) {
    if (w.kind !== 'czynsz' || !w.client_id) continue;
    if (!wplaty.has(w.client_id)) wplaty.set(w.client_id, []);
    wplaty.get(w.client_id).push(w);
  }
  const wynik = new Map(dane.clients.map((k) => [k.id, rozliczKlienta({
    naleznosci: naleznosci.get(k.id) ?? [], wplaty: wplaty.get(k.id) ?? [],
    saldoOtwarcia: k.opening_balance_gr ?? 0, dataStart, dzis, tolerancja, rozliczoneDo,
  })]));
  pamiec.set(dane, { klucz, wynik });
  return wynik;
}

// ---------------------------------------------------------------------
// Kartoteka rozrachunków (8.5)
// ---------------------------------------------------------------------

const OPIS_WPLATY = { przelew: 'Wpłata przelewem', gotowka: 'Wpłata gotówką', kaucja: 'Pokrycie z kaucji', blik: 'Wpłata BLIK',
  fv: 'Wpłata za fakturę (FV)' };

/**
 * Pozycje kartoteki od najstarszej: należności z terminem do dziś (Winien) i wpłaty czynszowe (Ma),
 * z saldem narastająco. Przy tej samej dacie najpierw należność, potem wpłata.
 * @returns {Array<{data, opis, winienGr, maGr, saldoGr, wplata?}>} wplata – wiersz payments (do odnośnika „popraw”)
 */
export function kartoteka({ pozycje, wplaty, saldoOtwarcia = 0, dataStart, dzis, rozliczoneDo = null }) {
  const wiersze = [];
  wplaty = wplaty.filter((w) => wplataLiczySie(w, { pozycje, rozliczoneDo, dataStart, dzis }));
  if (rozliczoneDo != null) {
    // Wszystko do rozliczoneDo uznane za uregulowane: jeden wiersz zamiast należności i wpłat sprzed tej daty.
    if (rozliczoneDo >= dataStart) saldoOtwarcia = 0;
    pozycje = pozycje.filter((p) => !p.rozliczone);
    wiersze.push({ data: rozliczoneDo, kolej: 0, opis: `Rozliczone do ${rozliczoneDo.slice(8, 10)}.${rozliczoneDo.slice(5, 7)}.${rozliczoneDo.slice(0, 4)}`,
      winienGr: 0, maGr: 0 });
  }
  if (saldoOtwarcia) {
    wiersze.push({ data: dataStart, kolej: 0, opis: 'Saldo otwarcia',
      winienGr: saldoOtwarcia < 0 ? -saldoOtwarcia : 0, maGr: saldoOtwarcia > 0 ? saldoOtwarcia : 0 });
  }
  for (const p of pozycje) {
    if (p.otwarcie || p.termin > dzis) continue;
    const okres = `${p.poczatek.slice(8, 10)}.${p.poczatek.slice(5, 7)}–${p.koniec.slice(8, 10)}.${p.koniec.slice(5, 7)}`;
    const zmiana = p.korektaGr ? ` (zmieniona o ${p.korektaGr > 0 ? '+' : ''}${(p.korektaGr / 100).toFixed(2).replace('.', ',')} zł${
      p.korektaOpis ? `: ${p.korektaOpis}` : ''})` : '';
    wiersze.push({ data: p.termin, kolej: 1, opis: `Należność ${p.kod} za ${okres}${zmiana}`, winienGr: p.kwotaGr, maGr: 0 });
  }
  for (const w of wplaty) {
    const rodzaj = w.amount_gr < 0 ? 'Zwrot nadpłaty' : OPIS_WPLATY[w.method] ?? 'Wpłata';
    const kod = w.rental_id ? pozycje.find((p) => p.najemId === w.rental_id)?.kod : null;
    const za = [kod, w.for_month ? `${w.for_month.slice(5, 7)}.${w.for_month.slice(0, 4)}` : null].filter(Boolean).join(', ');
    const opis = za ? `${rodzaj} za ${za}` : rodzaj;
    wiersze.push({ data: w.booked_on, kolej: 2, wplata: w, opis: w.title ? `${opis} · ${w.title}` : opis,
      winienGr: w.amount_gr < 0 ? -w.amount_gr : 0, maGr: w.amount_gr > 0 ? w.amount_gr : 0 });
  }
  wiersze.sort((a, b) => a.data.localeCompare(b.data) || a.kolej - b.kolej);
  let saldo = 0;
  return wiersze.map(({ kolej, ...w }) => {
    saldo += w.maGr - w.winienGr;
    return { ...w, saldoGr: saldo };
  });
}

/**
 * Skąd się wzięło saldo (0.25.0, „Saldo klikane do rozbicia”): saldo otwarcia + wpłaty − należności z terminem do dziś,
 * z podziałem należności na jednostki i wpłat na formy. Te same dane co rozliczKlienta, więc suma = r.saldoGr.
 * @param {{ pozycje: Array, wplaty: Array, saldoOtwarcia?: number, dzis: string }} p pozycje = rozliczKlienta().pozycje
 */
export function rozbicieSalda({ pozycje, wplaty, saldoOtwarcia = 0, dzis, rozliczoneDo = null, dataStart = null }) {
  if (rozliczoneDo != null && (!dataStart || rozliczoneDo >= dataStart)) saldoOtwarcia = 0;
  wplaty = wplaty.filter((w) => wplataLiczySie(w, { pozycje, rozliczoneDo, dataStart, dzis }));
  const wymagalne = pozycje.filter((p) => !p.otwarcie && !p.rozliczone && p.termin <= dzis);
  const jednostki = new Map();
  for (const p of wymagalne) {
    const j = jednostki.get(p.kod) ?? { kod: p.kod, liczba: 0, kwotaGr: 0, korektyGr: 0 };
    j.liczba += 1;
    j.kwotaGr += p.kwotaGr;
    j.korektyGr += p.korektaGr ?? 0;
    jednostki.set(p.kod, j);
  }
  const formy = new Map();
  let zwrotyGr = 0;
  for (const w of wplaty) {
    if (w.amount_gr < 0) { zwrotyGr += w.amount_gr; continue; }
    const f = formy.get(w.method) ?? { forma: w.method, opis: OPIS_WPLATY[w.method] ?? 'Wpłata', liczba: 0, kwotaGr: 0 };
    f.liczba += 1;
    f.kwotaGr += w.amount_gr;
    formy.set(w.method, f);
  }
  const naleznosciGr = wymagalne.reduce((a, p) => a + p.kwotaGr, 0);
  const wplatyGr = [...formy.values()].reduce((a, f) => a + f.kwotaGr, 0);
  const niezaplacone = pozycje.filter((p) => p.termin <= dzis && p.zaplaconoGr < p.kwotaGr)
    .map((p) => ({ ...p, brakGr: p.kwotaGr - p.zaplaconoGr, dniPo: Math.max(0, roznicaDni(p.termin, dzis)) }));
  return {
    otwarcieGr: saldoOtwarcia,
    rozliczoneDo,
    naleznosciGr,
    korektyGr: wymagalne.reduce((a, p) => a + (p.korektaGr ?? 0), 0),
    jednostki: [...jednostki.values()].sort((a, b) => String(a.kod).localeCompare(String(b.kod), 'pl', { numeric: true })),
    wplatyGr,
    formy: [...formy.values()].sort((a, b) => b.kwotaGr - a.kwotaGr),
    zwrotyGr,
    saldoGr: saldoOtwarcia + wplatyGr + zwrotyGr - naleznosciGr,
    niezaplacone,
    nastepne: pozycje.filter((p) => p.termin > dzis && p.zaplaconoGr < p.kwotaGr).slice(0, 3),
  };
}

// ---------------------------------------------------------------------
// Terminowość (5.5)
// ---------------------------------------------------------------------

/**
 * @param {Array} pozycje wynik rozliczKlienta().pozycje
 * @param {{dzis, tolerancja, miesiecy, progi}} o progi = PROGI_TERMINOWOSCI z config.js
 * @returns {{ miesiace: [{klucz, stan:'brak'|'ok'|'spoznienie'|'brak-zaplaty'|'czeka', dni}], procent, srednieOpoznienie,
 *   liczba, etykieta }}
 */
export function terminowosc(pozycje, { dzis, tolerancja = 0, miesiecy = 12, progi }) {
  const [y, m] = dzis.split('-').map(Number);
  const klucze = [];
  for (let i = miesiecy - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    klucze.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  const od = `${klucze[0]}-01`;
  const oceny = [];
  for (const p of pozycje) {
    if (p.otwarcie || p.rozliczone || p.termin < od || p.termin > dzis || !p.kwotaGr) continue;
    const granica = roznicaDni(p.termin, dzis);
    const zaplacona = p.zaplaconoGr >= p.kwotaGr && p.zaplaconoDnia;
    if (!zaplacona && granica <= tolerancja) { oceny.push({ p, stan: 'czeka' }); continue; }
    const opoznienie = zaplacona ? Math.max(0, roznicaDni(p.termin, p.zaplaconoDnia)) : granica;
    if (zaplacona && opoznienie <= tolerancja) oceny.push({ p, stan: 'ok', dni: 0 });
    else oceny.push({ p, stan: zaplacona ? 'spoznienie' : 'brak-zaplaty', dni: opoznienie });
  }

  const miesiace = klucze.map((klucz) => {
    const w = oceny.filter((o) => o.p.termin.startsWith(klucz));
    const dni = Math.max(0, ...w.map((o) => o.dni ?? 0));
    let stan = 'brak';
    if (w.some((o) => o.stan === 'brak-zaplaty')) stan = 'brak-zaplaty';
    else if (w.some((o) => o.stan === 'spoznienie')) stan = 'spoznienie';
    else if (w.some((o) => o.stan === 'ok')) stan = 'ok';
    else if (w.length) stan = 'czeka';
    return { klucz, stan, dni };
  });

  const ocenione = oceny.filter((o) => o.stan !== 'czeka');
  const terminowe = ocenione.filter((o) => o.stan === 'ok').length;
  const spoznione = ocenione.filter((o) => o.stan !== 'ok');
  const procent = ocenione.length ? terminowe / ocenione.length : null;
  let etykieta = 'Za mało danych';
  if (ocenione.length >= progi.minNaleznosci) {
    if (procent === 1 && ocenione.length >= progi.wzorowyMinNaleznosci) etykieta = 'Wzorowy';
    else if (procent >= progi.terminowy) etykieta = 'Terminowy';
    else if (procent >= progi.zdarzaSie) etykieta = 'Zdarza się spóźnić';
    else etykieta = 'Spóźnia się';
  }
  return {
    miesiace,
    procent,
    liczba: ocenione.length,
    srednieOpoznienie: spoznione.length ? Math.round(spoznione.reduce((x, o) => x + o.dni, 0) / spoznione.length) : 0,
    etykieta,
  };
}
