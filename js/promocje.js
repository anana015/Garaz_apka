// Promocje najmu (decyzja 12 z 10.11, prośby z 11.11 i 12.11): rabat % na N pierwszych miesięcy.
// Promocja to nie osobny mechanizm, tylko stawki w historii najmu (rental_rates):
//   [stawka 0 zł – końcówka miesiąca gratis], obniżona stawka, normalna stawka („koniec promocji”).
// Lista gotowych promocji jest w settings.promotions (migracja 007); null = lista domyślna.
//
// Reguła od 12.11.2026 (okresy miesięczne), N = liczba miesięcy promocji, dzień = dzień startu promocji:
//  - 1.–10.  bieżący miesiąc liczy się w całości jako 1. miesiąc promocji; normalna stawka od 1. dnia
//            miesiąca N miesięcy później (start 05.11, N = 2 → listopad i grudzień z rabatem, od 01.01 normalnie);
//  - 11.–22. promocja do tego samego dnia za N miesięcy włącznie, normalna stawka od następnego dnia; miesiąc
//            dzielony na części, każda do pełnych 10 zł (start 12.11 → 12.11–12.01 po 100 zł, od 13.01 po 200 zł:
//            listopad 60 zł, grudzień 100 zł, styczeń 40 + 120 = 160 zł, potem 200 zł);
//  - 23.–31. końcówka miesiąca gratis, potem N pełnych miesięcy z rabatem (start 25.11 → listopad 0 zł,
//            grudzień i styczeń po 100 zł, od 01.02 normalnie).
// Od 0.28.0 (prośba 28.12.2026) reguła to tylko podpowiedź: dni gratis na początku wybiera się osobno (gratis: brak / N dni /
// do końca miesiąca), a kwotę każdego miesiąca można wpisać ręcznie w podglądzie (zapis jako zmiana kwoty miesiąca).
// Podział miesiąca robią stawki „od dnia” (rental_rates.from_day, migracja 013) – js/okresy.js.
// Okresy dłuższe niż miesiąc (kwartał, pół roku, rok): reguła z 0.13.0 – N okresów, koniec na początku okresu.
// Jednorazowy SQL supabase/jednorazowe/promocja_startowa_boxy.sql (najmy sprzed 0.19.0) zostaje przy regule z 0.13.0.

import { naleznosciNajmu, pierwszyOkresOd } from './okresy.js';
import { dodajDni, dodajMiesiace, formatData, iso, parseData, roznicaDni } from './utils.js';

export const DOMYSLNE_PROMOCJE = Object.freeze([
  Object.freeze({ id: 'startowa', nazwa: 'Promocja startowa −50% / 2 mies.', rabat: 50, okresy: 2 }),
  Object.freeze({ id: 'pierwszy-miesiac', nazwa: 'Zniżka na pierwszy miesiąc', rabat: 50, okresy: 1 }),
]);

/** Powód stawki „normalna po promocji”. */
export const KONIEC_PROMOCJI = 'koniec promocji';
/** Dopisek powodu stawki 0 zł na końcówkę miesiąca (start od 23. dnia). */
export const GRATIS = ' – końcówka miesiąca gratis';

/** Dni gratis na początku – opcje formularza. „inne” = własna liczba dni (pole gratis_dni). */
export const OPCJE_GRATIS = Object.freeze([
  { wartosc: '', tekst: 'Bez dni gratis' },
  { wartosc: '7', tekst: 'Tydzień gratis' },
  { wartosc: '14', tekst: 'Dwa tygodnie gratis' },
  { wartosc: 'miesiac', tekst: 'Gratis do końca miesiąca' },
  { wartosc: 'inne', tekst: 'Inna liczba dni…' },
]);

/** Podpowiedź pola „Dni gratis” dla dnia startu: od 23. dnia – do końca miesiąca (jak dotąd), wcześniej – brak. */
export const domyslneGratis = (od) => ((parseData(od)?.d ?? 1) >= 23 ? 'miesiac' : '');

/**
 * Pole „Dni gratis” → parametr gratis planu: 0 | liczba dni | 'miesiac'. Zwraca { gratis } albo { blad }.
 * @param {object} w pola gratis i gratis_dni
 */
export function czytajGratis(w) {
  if (!w.gratis) return { gratis: 0 };
  if (w.gratis === 'miesiac') return { gratis: 'miesiac' };
  const dni = Number(String(w.gratis === 'inne' ? w.gratis_dni ?? '' : w.gratis).trim());
  return Number.isInteger(dni) && dni >= 1 && dni <= 92 ? { gratis: dni } : { gratis: 0, blad: 'Od 1 do 92 dni.' };
}

/** Lista promocji z ustawień albo domyślna. */
export function listaPromocji(ustawienia) {
  const lista = ustawienia?.promotions;
  return Array.isArray(lista) ? lista.filter((p) => p && p.id && p.nazwa) : [...DOMYSLNE_PROMOCJE];
}

/** „−50% przez 2 mies.” */
export const opisWarunkow = (p) => `−${String(p.rabat).replace('.', ',')}% przez ${p.okresy} mies.`;

/** Stawka promocyjna w groszach, zaokrąglona do pełnych złotych (decyzja „do potwierdzenia” z 0.4.2). */
export const stawkaPromocyjna = (normalnaGr, rabat) => Math.round((normalnaGr * (100 - rabat)) / 100 / 100) * 100;

/**
 * Rabat i liczba okresów z pól formularza. Zwraca { bledy, rabat, okresy }.
 * pola: nazwy pól z rabatem i liczbą okresów (różne w nowym najmie i w formularzu promocji).
 */
export function czytajWarunki(w, { rabat: poleRabatu = 'rabat', okresy: poleOkresow = 'okresy', bezRabatu = false } = {}) {
  const bledy = {};
  const rabat = Number(String(w[poleRabatu] ?? '').trim().replace(',', '.').replace(/%$/, ''));
  // bezRabatu: same dni gratis (rabat 0) – liczba miesięcy nie ma wtedy znaczenia.
  if (bezRabatu && rabat === 0) return { bledy, rabat: 0, okresy: 0 };
  if (!(rabat > 0 && rabat < 100)) bledy[poleRabatu] = 'Rabat od 1 do 99%.';
  const okresy = Number(String(w[poleOkresow] ?? '').trim());
  if (!Number.isInteger(okresy) || okresy < 1 || okresy > 24) bledy[poleOkresow] = 'Od 1 do 24 miesięcy.';
  return { bledy, rabat, okresy };
}

/** Reguła z 0.13.0 – dla okresów dłuższych niż miesiąc. */
function planOkresowy(najem, { promocyjnaGr, okresy, od }) {
  const poczatek = pierwszyOkresOd(najem, od);
  if (!poczatek) return null;
  const dlugosc = najem.period_months ?? 1;
  const koniec = pierwszyOkresOd(najem, dodajDni(dodajMiesiace(poczatek, okresy * dlugosc), -15));
  return { wariant: 'okresy', poczatek, gratisDo: null, promocjaOd: poczatek, koniec, promocyjnaGr, okresy };
}

/**
 * Plan promocji dla najmu od dnia `od` (domyślnie start najmu) przez `okresy` miesięcy – reguła z nagłówka pliku.
 * gratis (0.28.0): null – według reguły (od 23. dnia końcówka miesiąca gratis); 0 – bez dni gratis; N – pierwsze N dni
 * za 0 zł (koniec promocji się nie przesuwa); 'miesiac' – za 0 zł do końca miesiąca, potem `okresy` pełnych miesięcy.
 * rabat 0 – same dni gratis.
 * @returns {{ wariant, poczatek, gratisDo, promocjaOd, koniec, promocyjnaGr, okresy } | null}
 *   poczatek – pierwszy dzień promocji (także gratisowy); gratisDo – ostatni dzień gratis (albo null);
 *   promocjaOd – pierwszy dzień z rabatem; koniec – pierwszy dzień normalnej stawki (null – najem kończy się wcześniej);
 *   null – najem kończy się przed `od`.
 */
export function planPromocji(najem, { normalnaGr, rabat, okresy, od = najem.start_on, gratis = null }) {
  if (!parseData(od)) return null;
  const odDnia = od < najem.start_on ? najem.start_on : od;
  if (najem.end_on != null && odDnia > najem.end_on) return null;
  const promocyjnaGr = stawkaPromocyjna(normalnaGr, rabat);
  if ((najem.period_months ?? 1) !== 1) return rabat ? planOkresowy(najem, { promocyjnaGr, okresy, od: odDnia }) : null;   // dni gratis tylko przy okresach miesięcznych

  const p = parseData(odDnia);
  const pierwszy = iso(p.y, p.m, 1);
  const nastepny = dodajMiesiace(pierwszy, 1);
  const doKoncaMiesiaca = gratis === 'miesiac' || (gratis == null && p.d >= 23);
  const dniGratis = Number.isInteger(gratis) ? gratis : 0;
  if (!rabat) {
    if (!doKoncaMiesiaca && !dniGratis) return null;
    const koniec = doKoncaMiesiaca ? nastepny : dodajDni(odDnia, dniGratis);
    return { wariant: 'gratis', poczatek: odDnia, gratisDo: dodajDni(koniec, -1), dniGratis: doKoncaMiesiaca ? null : dniGratis,
      promocjaOd: null, koniec: najem.end_on != null && koniec > najem.end_on ? null : koniec, promocyjnaGr: 0, okresy: 0 };
  }
  let plan;
  if (doKoncaMiesiaca) {
    plan = { wariant: 'koniec-miesiaca', poczatek: odDnia, gratisDo: dodajDni(nastepny, -1), promocjaOd: nastepny,
      koniec: dodajMiesiace(pierwszy, okresy + 1) };
  } else if (p.d <= 10) {
    const poczatek = pierwszy < najem.start_on ? najem.start_on : pierwszy;
    plan = { wariant: 'poczatek-miesiaca', poczatek, gratisDo: null, promocjaOd: poczatek, koniec: dodajMiesiace(pierwszy, okresy) };
  } else {
    plan = { wariant: 'srodek-miesiaca', poczatek: odDnia, gratisDo: null, promocjaOd: odDnia,
      koniec: dodajDni(dodajMiesiace(odDnia, okresy), 1) };
  }
  if (dniGratis) {
    const platneOd = dodajDni(odDnia, dniGratis);
    // Gratis dłuższy niż promocja: od razu normalna stawka po dniach gratis.
    plan = { ...plan, poczatek: odDnia, gratisDo: dodajDni(platneOd, -1), dniGratis,
      promocjaOd: platneOd < plan.koniec ? platneOd : null, koniec: platneOd < plan.koniec ? plan.koniec : platneOd };
  }
  const poKoncu = (d) => najem.end_on != null && d > najem.end_on;
  return { ...plan, promocjaOd: plan.promocjaOd && poKoncu(plan.promocjaOd) ? null : plan.promocjaOd,
    koniec: poKoncu(plan.koniec) ? null : plan.koniec, promocyjnaGr, okresy };
}

/**
 * Wiersze rental_rates promocji: [0 zł do końca miesiąca], obniżona stawka, normalna od końca promocji.
 * from_day = stawka od swojego dnia (dzieli miesiąc); zawsze podane, żeby nadpisanie stawki z tą samą datą było pewne.
 */
export function wierszeStawek(najemId, plan, normalnaGr, powod) {
  const odDnia = (d) => plan.wariant !== 'okresy' && parseData(d).d !== 1;
  const wiersze = [];
  if (plan.gratisDo) {
    const dopisek = plan.dniGratis ? ` – ${plan.dniGratis} dni gratis` : GRATIS;
    wiersze.push({ rental_id: najemId, valid_from: plan.poczatek, amount_gr: 0, reason: `${powod}${dopisek}`, from_day: true });
  }
  if (plan.promocjaOd) {
    wiersze.push({ rental_id: najemId, valid_from: plan.promocjaOd, amount_gr: plan.promocyjnaGr, reason: powod,
      from_day: odDnia(plan.promocjaOd) });
  }
  if (plan.koniec) {
    wiersze.push({ rental_id: najemId, valid_from: plan.koniec, amount_gr: normalnaGr, reason: KONIEC_PROMOCJI,
      from_day: odDnia(plan.koniec) });
  }
  return wiersze;
}

/** Wiersze wymagają migracji 013 (stawka „od dnia” albo 0 zł). */
export const wymagajaMigracji013 = (wiersze) => wiersze.some((w) => w.from_day || w.amount_gr === 0);

/** Baza ma kolumnę from_day (migracja 013): rozpoznane po pobranych stawkach; bez stawek – nie wiadomo, więc tak. */
export const jestMigracja013 = (stawki = []) => !stawki.length || stawki.some((st) => 'from_day' in st);

/**
 * Kwoty w kolejnych miesiącach promocji – do podglądu przed zapisem:
 * [{ poczatek, koniec, kwotaGr, czesci }] od miesiąca startu promocji do pierwszego pełnego miesiąca po niej.
 * stawki – obecne stawki najmu (te sprzed promocji zostają, te od jej początku zastąpi promocja);
 * korekty – dotychczasowe zmiany kwot miesięcy (charge_adjustments) – zostają i są wliczone w kwotaGr.
 */
export function harmonogramPromocji(najem, { plan, normalnaGr, powod = 'promocja', stawki = [], korekty = [] }) {
  if (!plan) return [];
  const nowe = wierszeStawek(najem.id, plan, normalnaGr, powod);
  const wszystkie = [...stawki.filter((st) => st.valid_from < plan.poczatek), ...nowe];
  const p = parseData(plan.poczatek);
  const odMiesiaca = iso(p.y, p.m, 1);
  const koniec = plan.koniec ?? najem.end_on ?? dodajMiesiace(odMiesiaca, plan.okresy + 1);
  const k = parseData(koniec);
  // Do miesiąca, w którym zaczyna się normalna stawka; gdy zaczyna się 1. dnia – ten miesiąc też (pokazuje pełną kwotę).
  const doMiesiaca = iso(k.y, k.m, 1);
  return naleznosciNajmu({ ...najem, id: najem.id ?? 'nowy' }, {
    stawki: wszystkie, korekty, dataStart: najem.start_on, dzis: plan.poczatek,
    horyzontMiesiecy: Math.max(3, (plan.okresy ?? 1) * (najem.period_months ?? 1) + 14),
  }).filter((n) => n.poczatek >= (odMiesiaca < najem.start_on ? najem.start_on : odMiesiaca)
    && n.poczatek.slice(0, 7) <= doMiesiaca.slice(0, 7))
    .map(({ poczatek, koniec: kon, kwotaGr, czesci, stawkaGr, bazowaGr, korektaGr, korektaOpis }) => ({
      poczatek, koniec: kon, kwotaGr, czesci, stawkaGr, bazowaGr, korektaGr, korektaOpis }));
}

// ---------------------------------------------------------------------
// Ręczne kwoty miesięcy (0.28.0) – wspólne dla promocji i ekranu „Kwoty miesięcy”
// ---------------------------------------------------------------------

/** Powód zmiany kwoty, gdy nie wpisano własnego. */
export const POWOD_RECZNY = 'Ręczna zmiana kwoty';
/** Powód kwoty wpisanej w podglądzie promocji – należy do promocji: znika razem z nią i przy zmianie jej warunków. */
export const POWOD_PROMOCJI = 'promocja – kwota ustalona ręcznie';

/** Korekta z rozliczenia prądu (powiązana z odczytem licznika) – nie wolno jej zmieniać razem z ręczną kwotą. */
export const korektaPradu = (a, odczyty = []) => /^Prąd /.test(a.reason ?? '') || odczyty.some((o) => o.adjustment_id === a.id);

/**
 * Wpisane kwoty miesięcy → co zapisać w charge_adjustments, żeby miesiąc wynosił tyle, ile wpisano.
 * Ręczna korekta miesiąca, która już jest, zostaje poprawiona (albo usunięta, gdy wychodzi 0) zamiast dokładania kolejnej.
 * @param {string} najemId
 * @param {Array<{ poczatek, koniec, bazowaGr, korektaGr }>} miesiace należności po zmianie stawek (z dotychczasowymi korektami)
 * @param {Object<string, number>} kwoty { 'RRRR-MM-DD' (początek okresu): kwota w groszach }
 * @param {{ korekty?: Array, odczyty?: Array, powod?: string }} o korekty – wiersze charge_adjustments najmu
 * @returns {{ dodaj: Array, zmien: Array<{ id, amount_gr, reason }>, usun: Array }} usun – całe wiersze
 */
export function planKwotMiesiecy(najemId, miesiace, kwoty, { korekty = [], odczyty = [], powod = '' } = {}) {
  const wynik = { dodaj: [], zmien: [], usun: [] };
  for (const m of miesiace) {
    const nowa = kwoty[m.poczatek];
    if (nowa == null) continue;
    const roznica = nowa - (m.bazowaGr + m.korektaGr);
    if (!roznica) continue;
    const reczna = korekty.find((a) => a.period_start >= m.poczatek && a.period_start <= m.koniec && !korektaPradu(a, odczyty));
    if (!reczna) {
      wynik.dodaj.push({ rental_id: najemId, period_start: m.poczatek, amount_gr: roznica, reason: powod || POWOD_RECZNY });
    } else if (reczna.amount_gr + roznica === 0) wynik.usun.push(reczna);
    else wynik.zmien.push({ id: reczna.id, amount_gr: reczna.amount_gr + roznica, reason: powod || reczna.reason });
  }
  return wynik;
}

/** Nowa pozycja listy promocji (z formularza „Inna”). id unikalne w liście. */
export function nowaPozycja(lista, { nazwa, rabat, okresy }) {
  const tekst = String(nazwa ?? '').trim() || `Promocja ${opisWarunkow({ rabat, okresy })}`;
  const baza = tekst.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'promocja';
  let id = baza;
  for (let i = 2; lista.some((p) => p.id === id); i++) id = `${baza}-${i}`;
  return { id, nazwa: tekst.slice(0, 60), rabat, okresy };
}

// ---------------------------------------------------------------------
// Rozpoznawanie promocji i podwyżek w historii stawek (znaczniki, ekran „Promocje i podwyżki”, umowy)
// ---------------------------------------------------------------------

const posortuj = (stawki) => [...stawki].sort((a, b) => a.valid_from.localeCompare(b.valid_from));

/**
 * Wszystkie promocje w historii stawek najmu (także zakończone), od najstarszej:
 * [{ od, do, nazwa, promocyjnaGr, regularnaGr, gratisDo, wiersze }]; do = ostatni dzień promocji (null – bez końca).
 * Promocja = stawka tańsza od następnej stawki „koniec promocji” (z ewentualną stawką 0 zł przed nią),
 * albo – w starszych zapisach – stawka z powodem zaczynającym się od „promocja”.
 */
export function promocjeNajmu(stawki = []) {
  const st = posortuj(stawki);
  const wynik = [];
  const uzyte = new Set();
  st.forEach((k, j) => {
    if (k.reason !== KONIEC_PROMOCJI || j === 0) return;
    const glowna = st[j - 1];
    if (!(glowna.amount_gr < k.amount_gr) || glowna.reason === KONIEC_PROMOCJI) return;
    const wiersze = [glowna];
    const przed = st[j - 2];
    if (przed && przed.amount_gr === 0 && przed.reason !== KONIEC_PROMOCJI && glowna.amount_gr > 0) wiersze.unshift(przed);
    wiersze.forEach((w) => uzyte.add(w));
    wynik.push({
      od: wiersze[0].valid_from, do: dodajDni(k.valid_from, -1), nazwa: glowna.reason || 'promocja',
      promocyjnaGr: glowna.amount_gr, regularnaGr: k.amount_gr,
      gratisDo: wiersze.length > 1 ? dodajDni(glowna.valid_from, -1) : null, wiersze,
    });
  });
  st.forEach((w, i) => {
    if (uzyte.has(w) || w.reason === KONIEC_PROMOCJI || !/^promocja/i.test(w.reason ?? '')) return;
    const nastepna = st[i + 1];
    uzyte.add(w);
    wynik.push({ od: w.valid_from, do: nastepna ? dodajDni(nastepna.valid_from, -1) : null, nazwa: w.reason,
      promocyjnaGr: w.amount_gr, regularnaGr: nastepna?.amount_gr ?? null, gratisDo: null, wiersze: [w] });
  });
  return wynik.sort((a, b) => a.od.localeCompare(b.od));
}

/**
 * Trwająca promocja najmu w dniu `dzien` (znacznik „promocja do …”).
 * @returns {{ od, do: string|null, nazwa } | null} do – ostatni dzień promocji (null – do końca najmu)
 */
export function promocjaNajmu(stawki = [], dzien) {
  const p = promocjeNajmu(stawki).find((x) => x.od <= dzien && (x.do == null || x.do >= dzien));
  return p ? { od: p.od, do: p.do, nazwa: p.nazwa } : null;
}

/**
 * Podwyżki w historii stawek najmu: [{ od, zGr, naGr, powod }] – stawka wyższa od poprzedniej normalnej stawki.
 * Stawki promocji i powrót do normalnej stawki po promocji („koniec promocji”) nie są podwyżką.
 */
export function podwyzkiNajmu(stawki = []) {
  const promocyjne = new Set(promocjeNajmu(stawki).flatMap((p) => p.wiersze));
  const wynik = [];
  let poprzednia = null;
  for (const st of posortuj(stawki)) {
    if (promocyjne.has(st)) continue;
    if (poprzednia != null && st.reason !== KONIEC_PROMOCJI && st.amount_gr > poprzednia) {
      wynik.push({ od: st.valid_from, zGr: poprzednia, naGr: st.amount_gr, powod: st.reason ?? '' });
    }
    poprzednia = st.amount_gr;
  }
  return wynik;
}

/**
 * Zestawienie do ekranu „Promocje i podwyżki” (prośba 12.11): kto korzysta / korzystał z promocji, kto miał podwyżkę
 * i kiedy, ręczne zmiany kwot w miesiącach (charge_adjustments).
 * @param {{ rentals, rental_rates, charge_adjustments }} dane
 * @param {{ umowy: Map, klienci: Map, jednostki: Map, stawkiNajmu: Map }} indeksy
 * @returns {{ promocje: Array, podwyzki: Array, zmianyKwot: Array }}
 *   promocje: { najem, klient, jednostka, nazwa, od, do, gratisDo, promocyjnaGr, regularnaGr,
 *     status: 'trwa' | 'zaplanowana' | 'zakonczona' | 'przerwana' } (przerwana – najem skończył się w trakcie promocji)
 *   podwyzki: { najem, klient, jednostka, od, zGr, naGr, powod, zaplanowana }
 *   zmianyKwot: { najem, klient, jednostka, okres, kwotaGr, powod, id }
 */
export function zestawienieStawek(dane, indeksy, dzien) {
  const promocje = [];
  const podwyzki = [];
  const kontekst = (najem) => {
    const umowa = indeksy.umowy.get(najem.contract_id);
    return { najem, klient: umowa ? indeksy.klienci.get(umowa.client_id) ?? null : null, jednostka: indeksy.jednostki.get(najem.unit_id) ?? null };
  };
  for (const najem of dane.rentals) {
    const stawki = indeksy.stawkiNajmu.get(najem.id) ?? [];
    if (!stawki.length) continue;
    const k = kontekst(najem);
    for (const p of promocjeNajmu(stawki)) {
      const koniec = p.do && najem.end_on && najem.end_on < p.do ? najem.end_on : p.do ?? najem.end_on ?? null;
      let status;
      if (p.od > dzien) status = 'zaplanowana';
      else if (najem.end_on && p.do && najem.end_on < p.do) status = najem.end_on < dzien ? 'przerwana' : 'trwa';
      else status = koniec && koniec < dzien ? 'zakonczona' : 'trwa';
      promocje.push({ ...k, nazwa: p.nazwa, od: p.od, do: koniec, gratisDo: p.gratisDo, promocyjnaGr: p.promocyjnaGr,
        regularnaGr: p.regularnaGr, status });
    }
    for (const x of podwyzkiNajmu(stawki)) podwyzki.push({ ...k, ...x, zaplanowana: x.od > dzien });
  }
  const najmy = new Map(dane.rentals.map((n) => [n.id, n]));
  // Opłaty za prąd (0.23.0) to nie ręczne zmiany – są na ekranie „Prąd”.
  const zPradu = new Set((dane.power_readings ?? []).map((o) => o.adjustment_id).filter(Boolean));
  const zmianyKwot = (dane.charge_adjustments ?? []).filter((a) => najmy.has(a.rental_id) && !zPradu.has(a.id)
    && !/^Prąd /.test(a.reason ?? '')).map((a) => ({
    ...kontekst(najmy.get(a.rental_id)), okres: a.period_start, kwotaGr: a.amount_gr, powod: a.reason ?? '', id: a.id,
  }));
  return {
    promocje: promocje.sort((a, b) => b.od.localeCompare(a.od)),
    podwyzki: podwyzki.sort((a, b) => b.od.localeCompare(a.od)),
    zmianyKwot: zmianyKwot.sort((a, b) => b.okres.localeCompare(a.okres)),
  };
}

// ---------------------------------------------------------------------
// Jednorazowo (0.26.0, prośba 20.11.2026): promocja startowa −50% / 2 mies. dla WSZYSTKICH najmów boxów
// (trwających i zakończonych), które jeszcze nie mają promocji w historii stawek. Ta sama reguła co formularz
// „Promocja” (planPromocji, wierszeStawek). Ekran: #/promocja-boxow (Ustawienia → Promocje).
// ---------------------------------------------------------------------

/** Cena regularna boxu, gdy jednostka nie ma ceny z cennika (decyzja 20). */
export const CENA_REGULARNA_BOXU = Object.freeze({ box_duzy: 20000, box_maly: 18000 });

/**
 * Plan dla każdego najmu boxu.
 * Stawka normalna = stawka z historii najmu wyższa niż połowa ceny regularnej (stawka ≤ połowy to stawka promocyjna):
 * na start promocji – do wyliczenia rabatu, w dniu końca promocji – stawka po promocji (zachowuje podwyżki).
 * Brak takiej stawki – cena regularna (cennik jednostki albo 200 / 180 zł).
 * @returns {Array<{ najem, jednostka, klient, status, opis, plan?, wiersze?, doUsuniecia? }>}
 *   status: 'nowa' | 'uwaga' (dziś płaci stawkę promocyjną, a promocja według daty startu minęła – po zapisie
 *   od końca promocji normalna stawka) | 'ma-promocje' | 'brak'
 */
export function planPromocjiBoxow(dane, indeksy, { dzis, rabat = 50, okresy = 2, nazwa = DOMYSLNE_PROMOCJE[0].nazwa }) {
  const stawkiNajmu = new Map();
  for (const st of dane.rental_rates) {
    if (!stawkiNajmu.has(st.rental_id)) stawkiNajmu.set(st.rental_id, []);
    stawkiNajmu.get(st.rental_id).push(st);
  }
  const naDzien = (stawki, dzien) => {
    let w = null;
    for (const st of stawki) if (st.valid_from <= dzien && (!w || st.valid_from > w.valid_from)) w = st;
    return w?.amount_gr ?? null;
  };
  const wynik = [];
  for (const najem of dane.rentals) {
    const jednostka = indeksy.jednostki.get(najem.unit_id);
    if (!jednostka || !(jednostka.type in CENA_REGULARNA_BOXU)) continue;
    const klient = indeksy.klienci.get(indeksy.umowy.get(najem.contract_id)?.client_id) ?? null;
    const stawki = stawkiNajmu.get(najem.id) ?? [];
    const baza = { najem, jednostka, klient };
    if (promocjeNajmu(stawki).length) {
      wynik.push({ ...baza, status: 'ma-promocje', opis: 'Promocja jest już w historii stawek.' });
      continue;
    }
    const regularna = jednostka.list_price_gr || CENA_REGULARNA_BOXU[jednostka.type];
    const normalne = stawki.filter((st) => st.amount_gr * 2 > regularna);
    const najwczesniejsza = [...normalne].sort((a, b) => a.valid_from.localeCompare(b.valid_from))[0]?.amount_gr;
    const normalnaStart = naDzien(normalne, najem.start_on) ?? najwczesniejsza ?? regularna;
    const plan = planPromocji(najem, { normalnaGr: normalnaStart, rabat, okresy });
    if (!plan) {
      wynik.push({ ...baza, status: 'brak', opis: 'Nie da się wyliczyć promocji (sprawdź daty najmu).' });
      continue;
    }
    const normalnaPo = plan.koniec ? (naDzien(normalne, plan.koniec) ?? normalnaStart) : normalnaStart;
    const wiersze = wierszeStawek(najem.id, plan, normalnaPo, nazwa);
    // Jak w formularzu „Promocja”: stawki wpisane w trakcie promocji usuwamy, żeby nie nadpisały rabatu.
    const daty = new Set(wiersze.map((x) => x.valid_from));
    const doUsuniecia = stawki.filter((st) => !daty.has(st.valid_from) && st.valid_from > plan.poczatek
      && (!plan.koniec || st.valid_from < plan.koniec));
    const dzisiaj = najem.start_on <= dzis && (najem.end_on == null || najem.end_on >= dzis) ? naDzien(stawki, dzis) : null;
    const uwaga = plan.koniec && plan.koniec <= dzis && dzisiaj != null && dzisiaj * 2 <= regularna;
    wynik.push({
      ...baza, plan, wiersze, doUsuniecia, normalnaGr: normalnaPo,
      status: uwaga ? 'uwaga' : 'nowa',
      opis: uwaga ? `Dziś płaci ${(dzisiaj / 100).toFixed(0)} zł (stawka promocyjna), a promocja według daty startu skończyła się `
        + `${formatData(plan.koniec)}. Po zapisie od ${formatData(plan.koniec)} liczy się ${(normalnaPo / 100).toFixed(0)} zł – sprawdź, czy tak ma być.` : '',
    });
  }
  const KOLEJNOSC = { uwaga: 0, nowa: 1, brak: 2, 'ma-promocje': 3 };
  return wynik.sort((a, b) => KOLEJNOSC[a.status] - KOLEJNOSC[b.status] || b.najem.start_on.localeCompare(a.najem.start_on));
}

/**
 * Warunki istniejącej promocji do formularza (żeby dało się ją poprawić, a nie wpisywać od nowa):
 * { rabat, okresy, od, normalnaGr, gratis, gratis_dni } – z ostatniej promocji w historii stawek; null – brak promocji.
 */
export function warunkiPromocji(najem, stawki = []) {
  const p = promocjeNajmu(stawki).at(-1);
  if (!p?.regularnaGr) return null;
  const samGratis = p.promocyjnaGr === 0 && !p.gratisDo;
  const gratisDo = samGratis ? p.do : p.gratisDo;
  const koniecMiesiaca = gratisDo && dodajDni(dodajMiesiace(`${p.od.slice(0, 7)}-01`, 1), -1);
  const dni = gratisDo ? roznicaDni(p.od, gratisDo) + 1 : 0;
  const gratis = !gratisDo ? '' : gratisDo === koniecMiesiaca ? 'miesiac' : [7, 14].includes(dni) ? String(dni) : 'inne';
  const rabat = samGratis ? 0 : Math.round((1 - p.promocyjnaGr / p.regularnaGr) * 1000) / 10;
  let okresy = 2;
  if (!samGratis && p.do) {
    const { gratis: g } = czytajGratis({ gratis, gratis_dni: dni });
    for (let n = 1; n <= 24; n++) {
      if (planPromocji(najem, { normalnaGr: p.regularnaGr, rabat: rabat || 1, okresy: n, od: p.od, gratis: g })?.koniec === dodajDni(p.do, 1)) {
        okresy = n;
        break;
      }
    }
  }
  return { rabat, okresy, od: p.od, normalnaGr: p.regularnaGr, gratis, gratis_dni: gratis === 'inne' ? String(dni) : '', promocja: p };
}
