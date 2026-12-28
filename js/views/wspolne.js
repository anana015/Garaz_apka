// Fragmenty używane przez kilka widoków.

import { DOMYSLNE_USTAWIENIA } from '../config.js';
import { doCsv } from '../csv.js';
import { eksportDluznikow, eksportJednostek, eksportKlientow, eksportKosztow, eksportWplat } from '../eksport.js';
import { daneGrupy, GRUPY_RYCZALTU, NAGLOWEK_CSV, wierszeCsv, zestawienieRoku } from '../podatek.js';
import { adresWplaty, daneDoDnia, doPrzypisania, naKonto, wplataReczna } from '../dane.js';
import { rozliczenia, wplataLiczySie } from '../rozliczenia.js';
import { pobierzPlik } from '../ui.js';
import {
  esc, dzisiaj, kluczMiesiaca, zakresMiesiecy, etykietaMiesiaca, formatData, formatProcentBp, formatZl, MIESIACE, MIESIACE_KROTKO,
} from '../utils.js';

/** Ustawienia z bazy albo domyślne (tryb podglądu, pierwsze uruchomienie). */
export const ustawienia = (s) => ({ ...DOMYSLNE_USTAWIENIA, ...(s.dane.settings ?? {}) });

/** „listopad 2026” z daty RRRR-MM-DD. */
export const nazwaMiesiaca = (data) => `${MIESIACE[Number(data.slice(5, 7)) - 1]} ${data.slice(0, 4)}`;

/**
 * Szczegóły należności miesiąca (okresy.naleznosciNajmu): części przy stawkach „od dnia” – „1–12.01 po 100 zł: 40 zł
 * + 13–31.01 po 200 zł: 120 zł”, niepełny okres – „12.11–30.11”, pełny – ''.
 */
export function szczegolyNaleznosci(n) {
  const dm = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
  const zl = (gr) => formatZl(gr ?? 0, { grosze: false });
  if (n.czesci?.length) return n.czesci.map((c) => `${dm(c.od)}–${dm(c.do)} po ${zl(c.stawkaGr)}: ${zl(c.kwotaGr)}`).join(' + ');
  return n.rodzaj && n.rodzaj !== 'pelny' ? `${dm(n.poczatek)}–${dm(n.koniec)}` : '';
}

/**
 * Lista kwot w miesiącach (podgląd promocji, „Kwoty w miesiącach” przy najmie).
 * link(n) – opcjonalny adres „zmień” dla miesiąca.
 */
export function listaMiesiecy(naleznosci, { link = null } = {}) {
  return `<ul class="harmonogram">${naleznosci.map((n) => {
    const szczegoly = szczegolyNaleznosci(n);
    const korekta = n.korektaGr ? `zmieniono o ${n.korektaGr > 0 ? '+' : ''}${formatZl(n.korektaGr, { grosze: false })}${
      n.korektaOpis ? `: ${n.korektaOpis}` : ''}` : '';
    const dopisek = [szczegoly, korekta].filter(Boolean).join(' · ');
    const href = link?.(n);
    return `<li><span>${esc(nazwaMiesiaca(n.poczatek))}${dopisek ? ` <span class="wyciszony">(${esc(dopisek)})</span>` : ''}</span>
      <span class="kwota">${formatZl(n.kwotaGr)}${href ? ` <a class="maly" href="${esc(href)}">zmień</a>` : ''}</span></li>`;
  }).join('')}</ul>`;
}

/**
 * Poziomy wybór miesiąca od daty startu danych do bieżącego miesiąca (8.1).
 * zDat – daty, których miesiące też mają być na liście (np. wpłaty sprzed startu danych i zaplanowane).
 */
export function wyborMiesiaca(s, { zDat = [] } = {}) {
  const biezacy = kluczMiesiaca(dzisiaj());
  const od = kluczMiesiaca(ustawienia(s).data_start);
  const rokBiezacy = biezacy.slice(0, 4);
  const miesiace = [...new Set([...zakresMiesiecy(od <= biezacy ? od : biezacy, biezacy), ...zDat.map(kluczMiesiaca)])].sort();
  return `<div class="miesiace" role="group" aria-label="Miesiąc">${miesiace.map((k) => {
    const [y, m] = k.split('-');
    const krotko = MIESIACE_KROTKO[Number(m) - 1];
    const tekst = `${krotko[0].toUpperCase()}${krotko.slice(1)}${y !== rokBiezacy ? ` ${y}` : ''}`;
    return `<button type="button" data-akcja="miesiac" data-wartosc="${k}" aria-pressed="${k === s.ui.miesiac}"
      aria-label="${esc(etykietaMiesiaca(k))}">${esc(tekst)}</button>`;
  }).join('')}</div>`;
}

/** Przewija pasek miesięcy tak, żeby wybrany był na środku (wywoływane w poRenderze). */
export function pokazWybranyMiesiac(root) {
  const btn = root.querySelector('.miesiace [aria-pressed="true"]');
  const pasek = btn?.parentElement;
  if (!btn || pasek.scrollWidth <= pasek.clientWidth) return;
  const b = btn.getBoundingClientRect();
  const p = pasek.getBoundingClientRect();
  pasek.scrollLeft += (b.left - p.left) - (p.width - b.width) / 2;
  // Szerokość przycisków zmienia się po wczytaniu czcionek – wtedy wyśrodkuj jeszcze raz.
  if (document.fonts?.status === 'loading') document.fonts.ready.then(() => pokazWybranyMiesiac(root));
}

/** Rozliczenia wszystkich klientów na dziś (rozliczenia.js; liczone raz na stan danych). */
export function rozliczeniaKlientow(s) {
  const u = ustawienia(s);
  return rozliczenia(s.dane, { dataStart: u.data_start, dzis: dzisiaj(), tolerancja: u.tolerance_days, rozliczoneDo: u.settled_through ?? null });
}

/** Wpłaty do przypisania – bez tych z okresu uznanego za rozliczony (Ustawienia → Rozliczenia → „Rozliczone do”). */
export function wplatyDoPrzypisania(s) {
  return doPrzypisania(s.dane.payments, ustawienia(s).settled_through ?? null);
}

/** Dane do przychodu, ryczałtu i zysku: bez wpłat zaplanowanych (z datą w przyszłości). */
export const daneDoDzis = (s) => daneDoDnia(s.dane, dzisiaj());

/** Są wpłaty za faktury – wtedy Raporty i Pulpit dzielą przychód na najem i FV. Bez nich podziału nie ma. */
export const saFaktury = (s) => s.dane.payments.some((w) => w.method === 'fv' && ['czynsz', 'przychod_inny'].includes(w.kind));

// ---------------------------------------------------------------------
// Wpłaty (0.28.0): wiersz listy, „Za miesiąc”, wpłaty spoza salda
// ---------------------------------------------------------------------

/** „październik 2026” z for_month. */
export const opisZaMiesiac = (w) => (w.for_month ? etykietaMiesiaca(kluczMiesiaca(w.for_month)) : '');

/** Czy wpłata czynszu klienta jest w jego saldzie: 'liczy' | 'zaplanowana' | 'rozliczone' | null (nie dotyczy salda). */
export function stanWplaty(s, w) {
  const dzis = dzisiaj();
  if (w.booked_on > dzis) return 'zaplanowana';
  if (w.kind !== 'czynsz' || !w.client_id) return null;
  const u = ustawienia(s);
  const pozycje = rozliczeniaKlientow(s).get(w.client_id)?.pozycje ?? [];
  return wplataLiczySie(w, { pozycje, rozliczoneDo: u.settled_through ?? null, dataStart: u.data_start, dzis }) ? 'liczy' : 'rozliczone';
}

/**
 * Miesiące do pola „Za miesiąc”: rok wstecz – rok w przód, z tym, ile w danym miesiącu brakuje.
 * Pusta lista, gdy klient nie ma należności.
 */
export function opcjeMiesiecyWplaty(s, klientId, wybrany = null) {
  const pozycje = (rozliczeniaKlientow(s).get(klientId)?.pozycje ?? []).filter((p) => !p.otwarcie);
  if (!pozycje.length) return [];
  const [y, m] = dzisiaj().split('-').map(Number);
  const klucz = (przesuniecie) => {
    const i = y * 12 + (m - 1) + przesuniecie;
    return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
  };
  const klucze = new Set(zakresMiesiecy(klucz(-12), klucz(12)));
  if (wybrany) klucze.add(kluczMiesiaca(wybrany));
  return [...klucze].sort().reverse().flatMap((k) => {
    const wMiesiacu = pozycje.filter((p) => kluczMiesiaca(p.poczatek) <= k && kluczMiesiaca(p.koniec) >= k);
    if (!wMiesiacu.length && k !== kluczMiesiaca(wybrany ?? '')) return [];
    const brak = wMiesiacu.reduce((x, p) => x + Math.max(0, p.kwotaGr - p.zaplaconoGr), 0);
    const stan = wMiesiacu.length && wMiesiacu.every((p) => p.rozliczone) ? 'okres rozliczony' : brak ? `brakuje ${formatZl(brak)}` : 'opłacony';
    return [{ wartosc: `${k}-01`, tekst: `${etykietaMiesiaca(k)} – ${stan}` }];
  });
}

/** for_month do zapisu: bez klucza, gdy puste i wcześniej też puste – zapis działa wtedy także bez migracji 020. */
export function poleMiesiaca(miesiac, poprzednia = null) {
  if (miesiac) return { for_month: miesiac };
  return poprzednia?.for_month ? { for_month: null } : {};
}

const OPIS_FORMY = { gotowka: 'gotówka', przelew: 'przelew', blik: 'BLIK', fv: 'FV', kaucja: 'z kaucji' };

/** Wiersz listy wpłat – cały jest odnośnikiem do poprawienia wpłaty. naKarcie: lista na karcie klienta (bez nazwy klienta). */
export function wierszWplaty(s, w, { naKarcie = false } = {}) {
  const klient = w.client_id ? s.indeksy.klienci.get(w.client_id) : null;
  const reczna = wplataReczna(w);
  const zWyciagu = !reczna && w.method !== 'kaucja';
  const forma = OPIS_FORMY[w.method] ?? w.method;
  const konto = s.indeksy.konta.get(w.bank_account_id)?.name;
  const nazwa = reczna || w.method === 'kaucja' ? (klient?.name ?? forma) : (w.counterparty || '—');
  const opis = [];
  if (w.kind === 'pominieta') opis.push('<span class="status wylaczona">pominięta</span>');
  else {
    if (zWyciagu && !naKarcie && klient) opis.push(esc(klient.name));
    if (zWyciagu && w.kind === 'czynsz' && !klient) opis.push('<span class="status czesciowo">Do przypisania</span>');
    if (zWyciagu && klient && !w.match_confirmed) opis.push('<span class="status czesciowo">sprawdź</span>');
    if (!naKarcie && (!zWyciagu || w.method !== 'przelew')) opis.push(forma + (reczna && naKonto(w.method) && konto ? ` · ${esc(konto)}` : ''));
    if (w.kind === 'kaucja') opis.push('kaucja');
    if (w.kind === 'przychod_inny') opis.push('inny przychód');
    const kod = w.rental_id && s.indeksy.jednostki.get(s.dane.rentals.find((n) => n.id === w.rental_id)?.unit_id)?.code;
    const za = [kod && esc(kod), opisZaMiesiac(w)].filter(Boolean).join(', ');
    if (za) opis.push(`za ${za}`);
    const stan = stanWplaty(s, w);
    if (stan === 'zaplanowana') opis.push('<span class="status zajeta">zaplanowana</span>');
    if (stan === 'rozliczone') opis.push('<span class="status wylaczona">poza saldem – okres rozliczony</span>');
  }
  const tytul = naKarcie ? formatData(w.booked_on) : nazwa;
  const pod = [naKarcie ? [forma, konto].filter(Boolean).join(' · ') : formatData(w.booked_on), w.title || (reczna ? w.note : null)]
    .filter(Boolean).map(esc).join(' · ');
  const etykieta = `${zWyciagu && !klient ? 'Przypisz' : 'Popraw'} wpłatę ${nazwa}, ${formatData(w.booked_on)}, ${formatZl(w.amount_gr)}`;
  return `<li><a class="wiersz" href="${adresWplaty(w)}" aria-label="${esc(etykieta)}">
    <div class="glowna"><strong>${esc(tytul)}</strong><span>${pod}</span></div>
    <div class="prawa"><div class="kwota">${formatZl(w.amount_gr)}</div><div class="maly">${opis.join(' · ')}</div></div></a></li>`;
}

/** Pasek postępu (np. próg 100 000 zł, limit VAT). klasa: '' | 'czesciowo' | 'zalega'. */
export const pasekPostepu = (udzial, klasa = '') => `<div class="pasek-postepu ${klasa}" role="presentation">
  <span style="width:${Math.min(100, Math.max(0, udzial * 100)).toFixed(1)}%"></span></div>`;

/**
 * Próg wyższej stawki ryczałtu (6.3): przychód od początku roku na tle progu, data przekroczenia albo prognoza.
 * p – wynik podatek.progRoku().
 */
export function opisProgu(p, u) {
  const klasa = p.dataPrzekroczenia ? 'czesciowo' : '';
  let opis;
  if (p.dataPrzekroczenia) {
    opis = `<span class="status czesciowo">Od ${formatData(p.dataPrzekroczenia)} nadwyżka jest opodatkowana stawką ${formatProcentBp(u.tax_rate_high_bp)}</span>`;
  } else if (p.prognoza) {
    opis = `<span class="wyciszony">Prognoza przekroczenia: ${esc(etykietaMiesiaca(p.prognoza))} (${
      Math.ceil(Number(p.prognoza.slice(5)) / 3)}. kwartał) – średnia z 3 ostatnich pełnych miesięcy</span>`;
  } else opis = '<span class="wyciszony">W tym roku bez przekroczenia przy obecnym tempie</span>';
  return `<div class="limit">
    <p><strong>Próg ${formatZl(p.progGr, { grosze: false })}</strong> (stawka ${formatProcentBp(u.tax_rate_low_bp)} → ${
  formatProcentBp(u.tax_rate_high_bp)})<br>
      <span class="kwota">${formatZl(p.sumaGr)}</span> od początku roku (${Math.round(p.udzial * 100)}%)</p>
    ${pasekPostepu(p.udzial, klasa)}<p class="maly">${opis}</p></div>`;
}

/**
 * Karta „Terminowość” na karcie klienta (prośba 11.11: na razie wyłączona, z możliwością włączenia
 * w Ustawieniach → Karta klienta). Zapamiętane na tym urządzeniu (localStorage), bez migracji bazy.
 */
const KLUCZ_TERMINOWOSCI = 'najem.terminowoscKlienta';
const terminowoscZUrzadzenia = () => { try { return localStorage.getItem(KLUCZ_TERMINOWOSCI) === '1'; } catch { return false; } };

/**
 * Własny układ karty klienta (0.23.0, settings.client_card_layout – migracja 017): kolejność kart, szeroka / wąska,
 * widoczna / ukryta. Brak zapisu = układ domyślny (terminowość – jak dawny przełącznik na tym urządzeniu).
 */
export const KARTY_KLIENTA = Object.freeze([
  { id: 'saldo', nazwa: 'Saldo' },
  { id: 'wplaty', nazwa: 'Wpłaty' },
  { id: 'notatki', nazwa: 'Notatki i historia kontaktu' },
  { id: 'najmy', nazwa: 'Najmy' },
  { id: 'bramy', nazwa: 'Bramy' },
  { id: 'kontakt', nazwa: 'Kontakt' },
  { id: 'terminowosc', nazwa: 'Terminowość' },
  { id: 'kaucja', nazwa: 'Kaucja' },
  { id: 'dokumenty', nazwa: 'Dokumenty' },
  { id: 'kartoteka', nazwa: 'Kartoteka rozrachunków' },
  { id: 'platnicy', nazwa: 'Płatnicy' },
]);
export const domyslnyUklad = () => KARTY_KLIENTA.map(({ id }) => ({
  id, szeroka: id === 'kartoteka', widoczna: id !== 'terminowosc',
}));

/** Układ karty klienta: zapisane karty w kolejności + karty dodane w nowszych wersjach (na końcu, domyślnie). */
export function ukladKarty(s) {
  const zapisany = ustawienia(s).client_card_layout;
  const znane = new Set(KARTY_KLIENTA.map((k) => k.id));
  if (!Array.isArray(zapisany)) {
    return domyslnyUklad().map((k) => (k.id === 'terminowosc' ? { ...k, widoczna: terminowoscZUrzadzenia() } : k));
  }
  const wynik = zapisany.filter((k) => k && znane.has(k.id))
    .map((k) => ({ id: k.id, szeroka: Boolean(k.szeroka), widoczna: k.widoczna !== false }));
  for (const k of domyslnyUklad()) if (!wynik.some((x) => x.id === k.id)) wynik.push(k);
  return wynik;
}

/** Karta „Terminowość” widoczna (karta klienta i Raporty). */
export const pokazTerminowosc = (s) => ukladKarty(s).find((k) => k.id === 'terminowosc')?.widoczna ?? false;

/** Eksporty CSV (rozdz. 10) – wspólne dla Ustawień i Raportów. rodzaj: klienci | jednostki | wplaty | dluznicy | ryczalt. */
export const EKSPORTY = Object.freeze({
  klienci: 'Klienci',
  jednostki: 'Jednostki',
  wplaty: 'Wpłaty',
  dluznicy: 'Dłużnicy',
  koszty: 'Koszty',
  ryczalt: 'Ryczałt (PIT-28)',
});

export function pobierzEksport(s, rodzaj, { rok, od, do: doDnia } = {}) {
  const dzis = dzisiaj();
  const u = ustawienia(s);
  const o = { dzis, ustawienia: u };
  let wynik;
  let nazwa;
  if (rodzaj === 'klienci') [wynik, nazwa] = [eksportKlientow(s.dane, o), 'klienci'];
  else if (rodzaj === 'jednostki') [wynik, nazwa] = [eksportJednostek(s.dane, o), 'jednostki'];
  else if (rodzaj === 'wplaty') {
    wynik = eksportWplat(s.dane, rok ? { od: `${rok}-01-01`, do: `${rok}-12-31` } : {});
    nazwa = rok ? `wplaty_${rok}` : 'wplaty';
  } else if (rodzaj === 'koszty') {
    wynik = eksportKosztow(s.dane, { od, do: doDnia });
    nazwa = od && doDnia ? `koszty_${od}_${doDnia}` : 'koszty';
  } else if (rodzaj === 'dluznicy') [wynik, nazwa] = [eksportDluznikow(s.dane, o), 'dluznicy'];
  else if (rodzaj === 'ryczalt') {
    const r = rok ?? Number(dzis.slice(0, 4));
    // Osobne liczniki (Millennium, pozostałe konta, gotówka) jeden pod drugim, z kolumną „licznik”.
    wynik = { naglowek: ['licznik', ...NAGLOWEK_CSV], wiersze: GRUPY_RYCZALTU.flatMap((g) =>
      wierszeCsv(zestawienieRoku(daneGrupy(s.dane, g.id), { rok: r, dzis, ustawienia: u })).map((w) => [g.nazwa, ...w])) };
    nazwa = `ryczalt_${r}`;
  } else return;
  pobierzPlik(`${nazwa}_${dzis}.csv`, doCsv(wynik.naglowek, wynik.wiersze));
}

/**
 * Jednostki klienta do pola „Za jednostkę” (ręczne przypisanie wpłaty, payments.rental_id).
 * Pusta lista, gdy klient ma mniej niż 2 najmy – wtedy pola nie pokazujemy (i tak wszystko idzie na ten jeden najem).
 */
export function opcjeNajmowKlienta(s, klientId) {
  const najmy = s.indeksy.najmyKlienta.get(klientId) ?? [];
  if (najmy.length < 2) return [];
  return [...najmy].sort((a, b) => (a.end_on != null) - (b.end_on != null)
    || (s.indeksy.jednostki.get(a.unit_id)?.code ?? '').localeCompare(s.indeksy.jednostki.get(b.unit_id)?.code ?? '', 'pl', { numeric: true }))
    .map((n) => ({ wartosc: n.id, tekst: `${s.indeksy.jednostki.get(n.unit_id)?.code ?? '?'}${n.end_on ? ` (zakończony ${n.end_on})` : ''}` }));
}

/**
 * rental_id do zapisu: bez klucza, gdy puste i wcześniej też puste – zapis działa wtedy także bez migracji 006.
 * Zwraca obiekt do rozłożenia w wierszu zapisu.
 */
export function poleNajmu(rentalId, poprzednia = null) {
  if (rentalId) return { rental_id: rentalId };
  return poprzednia?.rental_id ? { rental_id: null } : {};
}
