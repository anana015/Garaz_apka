// Wpłaty (8.2): filtry, wyszukiwanie, lista, dodawanie i poprawianie wpłat.
// Adresy: #/wplaty, #/wplaty/gotowka[?klient=<id>] (nowa wpłata: gotówka, przelew, BLIK, FV), #/wplaty/przelew[?klient=<id>],
// #/wplaty/<id>/edycja (wpłata wpisana ręcznie), #/wplaty/<id>/przypisz (z wyciągu i z kaucji: klient, rodzaj, „Zapamiętaj
// płatnika”, „Popraw dane wpłaty”), #/wplaty/fv (oznaczanie starszych wpłat jako FV).
// Każdą wpłatę można poprawić, także z okresu rozliczonego; data dowolna (przyszła = wpłata zaplanowana).

import { FORMY_WPLAT, jestMigracja020, klientNaFV, naKonto, najemZakonczony, wplataReczna, wplatyDoOznaczeniaFV } from '../dane.js';
import {
  formularz, maBledy, obszar, opcje, pole, przelacznik, stanFormularza, wartosciFormularza, wybor, zapisz,
} from '../formularz.js';
import { filtry, poleSzukaj, przycisk, pustyStan } from '../ui.js';
import {
  esc, dzisiaj, formatZl, formatData, formatRachunek, kwotaDoPola, normalizujTekst, kluczMiesiaca, etykietaMiesiaca,
  odmiana, porownajKody,
} from '../utils.js';
import { RODZAJE_GOTOWKI, walidujDaneWplaty, walidujGotowke, zaMiesiacWplaty } from '../walidacja.js';
import { pasujaceDoPlatnika, planZapamietania } from '../rozpoznanie.js';
import { poleKlienta, zarejestruj } from '../wyborKlienta.js';
import {
  opcjeMiesiecyWplaty, opcjeNajmowKlienta, opisZaMiesiac, poleMiesiaca, poleNajmu, pokazWybranyMiesiac, ustawienia,
  wierszWplaty, wplatyDoPrzypisania, wyborMiesiaca,
} from './wspolne.js';

const FILTRY = {
  wszystkie: { tekst: 'Wszystkie', warunek: (w, s) => kluczMiesiaca(w.booked_on) === s.ui.miesiac },
  'do-przypisania': {
    tekst: 'Do przypisania',
    warunek: (w, s) => w.kind === 'czynsz' && !w.client_id && !(w.booked_on <= (ustawienia(s).settled_through ?? '')),
  },
  gotowka: { tekst: 'Gotówka', warunek: (w) => w.method === 'gotowka' },
  blik: { tekst: 'BLIK', warunek: (w) => w.method === 'blik' },
  fv: { tekst: 'FV', warunek: (w) => w.method === 'fv' },
  zaplanowane: { tekst: 'Zaplanowane', warunek: (w) => w.booked_on > dzisiaj() },
  reczne: { tekst: 'Wpisane ręcznie', warunek: (w) => w.method !== 'gotowka' && wplataReczna(w) },
  kaucje: { tekst: 'Kaucje', warunek: (w) => w.kind === 'kaucja' },
  pominiete: { tekst: 'Pominięte', warunek: (w) => w.kind === 'pominieta' },
};

const PUSTE = {
  wszystkie: (s) => `Brak wpłat w miesiącu ${etykietaMiesiaca(s.ui.miesiac)}.`,
  'do-przypisania': () => 'Wszystkie wpłaty są przypisane.',
  gotowka: () => 'Brak wpłat gotówkowych.',
  blik: () => 'Brak wpłat BLIK.',
  fv: () => 'Brak wpłat za faktury.',
  zaplanowane: () => 'Brak wpłat z datą w przyszłości.',
  reczne: () => 'Brak przelewów, BLIK-ów i FV wpisanych ręcznie.',
  kaucje: () => 'Brak kaucji wpłaconych przelewem.',
  pominiete: () => 'Brak pominiętych wpłat.',
};

const RODZAJE_PRZELEWU = { czynsz: 'Czynsz', kaucja: 'Kaucja', przychod_inny: 'Inny przychód', pominieta: 'Pomiń (nie dotyczy najmu)' };

function lista(s) {
  const wszystkie = s.dane.payments;
  const akcje = `<div class="pasek-akcji">
    ${przycisk({ tekst: 'Wczytaj wyciąg', href: '#/import', ikona: 'import' })}
    ${przycisk({ tekst: 'Dodaj wpłatę', href: '#/wplaty/gotowka', drugi: true, ikona: 'plus' })}</div>`;
  if (!wszystkie.length) {
    return akcje + pustyStan('Nie ma jeszcze wpłat. Wczytaj wyciąg z banku albo dodaj wpłatę.');
  }
  const doFV = wplatyDoOznaczeniaFV(s.dane, s.indeksy.najmyKlienta, dzisiaj());
  const banerFV = doFV.length ? `<p class="baner"><span>${odmiana(doFV.length, ['wpłata', 'wpłaty', 'wpłat'])} od klientów na FV liczy się
    dziś do ryczałtu i limitu VAT. <a href="#/wplaty/fv">Oznacz jako FV</a></span></p>` : '';

  const filtr = s.ui.filtry.wplaty ?? 'wszystkie';
  const szukane = normalizujTekst(s.ui.szukaj.wplaty);
  const klientNazwa = (w) => (w.client_id ? s.indeksy.klienci.get(w.client_id)?.name ?? '' : '');
  const widoczne = wszystkie
    .filter((w) => FILTRY[filtr].warunek(w, s))
    .filter((w) => !szukane || normalizujTekst(
      `${w.counterparty ?? ''} ${klientNazwa(w)} ${w.title ?? ''} ${w.note ?? ''} ${formatZl(w.amount_gr, { waluta: false })}`)
      .includes(szukane))
    .sort((a, b) => b.booked_on.localeCompare(a.booked_on) || b.created_at.localeCompare(a.created_at));

  // „Zaplanowane” tylko wtedy, gdy są wpłaty z datą w przyszłości.
  const zaplanowane = wszystkie.filter((w) => FILTRY.zaplanowane.warunek(w)).length;
  const liczby = { 'do-przypisania': wplatyDoPrzypisania(s).length, zaplanowane };
  const opcjeFiltra = Object.entries(FILTRY).filter(([id]) => id !== 'zaplanowane' || zaplanowane || filtr === id)
    .map(([id, f]) => ({ id, tekst: f.tekst, liczba: liczby[id] }));

  return `${akcje}${banerFV}
    ${filtry(opcjeFiltra, filtr, 'Rodzaj wpłat')}
    ${filtr === 'wszystkie' ? wyborMiesiaca(s, { zDat: wszystkie.map((w) => w.booked_on) }) : ''}
    ${poleSzukaj('wplaty', s.ui.szukaj.wplaty, 'Szukaj po nadawcy, kliencie, tytule, kwocie')}
    <section class="karta">
      ${widoczne.length ? `<ul class="lista">${widoczne.map((w) => wierszWplaty(s, w)).join('')}</ul>`
        : pustyStan(szukane ? 'Nic nie pasuje do wyszukiwania.' : PUSTE[filtr](s))}
    </section>
    ${filtr === 'do-przypisania' && widoczne.length ? '<p class="podpowiedz">Kliknij wpłatę, żeby przypisać ją do klienta.</p>'
    : '<p class="podpowiedz">Dotknij wpłaty, żeby ją poprawić.</p>'}`;
}

// ---------------------------------------------------------------------
// Formularz wpłaty wpisywanej ręcznie: gotówka, przelew, BLIK, FV
// ---------------------------------------------------------------------

/** Klienci do listy wyboru: najpierw z trwającym najmem, w nazwie numery jednostek; na końcu klienci z archiwum. */
function opcjeKlientow(s) {
  const dzien = dzisiaj();
  return s.dane.clients
    .map((k) => {
      const najmy = (s.indeksy.najmyKlienta.get(k.id) ?? []).filter((n) => !najemZakonczony(n, dzien));
      const kody = najmy.map((n) => s.indeksy.jednostki.get(n.unit_id)?.code).filter(Boolean).sort(porownajKody);
      return { k, kody };
    })
    .sort((a, b) => Boolean(a.k.archived) - Boolean(b.k.archived) || (b.kody.length > 0) - (a.kody.length > 0)
      || a.k.name.localeCompare(b.k.name, 'pl'))
    .map(({ k, kody }) => ({
      wartosc: k.id,
      tekst: `${k.name}${kody.length ? ` (${kody.join(', ')})` : ''}${k.archived ? ' (archiwum)' : ''}`,
    }));
}

/** „Za miesiąc” – dla czynszu wybranego klienta; wskazany miesiąc jest pokrywany jako pierwszy. */
function poleZaMiesiac(s, f) {
  const lista = f.wartosci.client_id && (f.wartosci.kind ?? 'czynsz') === 'czynsz'
    ? opcjeMiesiecyWplaty(s, f.wartosci.client_id, f.wartosci.for_month || null) : [];
  if (!lista.length) return '';
  return wybor(f, { nazwa: 'for_month', etykieta: 'Za miesiąc', opcje: lista, odswiez: true,
    pusta: 'Automatycznie – od najstarszej należności' });
}

/** Co się stanie z wpłatą: data w przyszłości, okres rozliczony. '' – zwykła wpłata. */
function uwagaDaty(s, { booked_on: dzien, for_month: miesiac, kind }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dzien ?? '')) return '';
  const u = ustawienia(s);
  const rozliczone = u.settled_through ?? null;
  const uwagi = [];
  if (dzien > dzisiaj()) {
    uwagi.push(`Data w przyszłości: zapiszę wpłatę jako <strong>zaplanowaną</strong>. Do salda i przychodu wejdzie ${formatData(dzien)}.`);
  }
  if (kind === 'czynsz' && miesiac && rozliczone && miesiac.slice(0, 7) <= rozliczone.slice(0, 7)
    && miesiac.slice(0, 7) < dzisiaj().slice(0, 7)) {
    uwagi.push(`Okres do ${formatData(rozliczone)} jest oznaczony jako rozliczony, więc ta wpłata nie zmieni salda klienta (nie zrobi nadpłaty).`);
  } else if (kind === 'czynsz' && !miesiac && ((rozliczone && dzien <= rozliczone) || dzien < u.data_start)) {
    uwagi.push(`Wszystko do ${formatData(rozliczone ?? u.data_start)} jest oznaczone jako rozliczone, więc ta wpłata
      <strong>nie zmieni salda</strong>. Jeśli jest za późniejszy miesiąc, wybierz go w polu „Za miesiąc”.`);
  }
  return uwagi.length ? `<p class="baner" role="status"><span>${uwagi.join('<br>')}</span></p>` : '';
}

/** Forma płatności, której zwykle używa klient (z „Gdzie płaci” najmu); null – nie wiadomo. */
function formaKlienta(s, klientId) {
  const najmy = (s.indeksy.najmyKlienta.get(klientId) ?? []).filter((n) => !najemZakonczony(n, dzisiaj()));
  if (klientNaFV(s.indeksy.najmyKlienta.get(klientId), dzisiaj())) return 'fv';
  return najmy.length ? najmy[0].pay_method ?? 'przelew' : null;
}

const opcjeKont = (s, wybrane) => s.dane.bank_accounts.filter((k) => !k.archived || k.id === wybrane)
  .map((k) => ({ wartosc: k.id, tekst: k.name }));

const OPCJE_FORM = Object.entries(FORMY_WPLAT).map(([wartosc, tekst]) => ({ wartosc, tekst }));

/** Forma, konto, kwota i data – wspólne dla nowej wpłaty i poprawiania wpłaty z wyciągu. */
function polaDanychWplaty(s, f, { legenda = 'Forma' } = {}) {
  const forma = f.wartosci.method;
  return `${opcje(f, { nazwa: 'method', legenda, odswiez: true, opcje: OPCJE_FORM,
    podpowiedz: forma === 'fv' ? 'Wpłata za fakturę zmienia saldo klienta, ale nie liczy się do ryczałtu ani limitu VAT.' : '' })}
    ${forma !== 'gotowka' ? wybor(f, { nazwa: 'bank_account_id', etykieta: 'Na konto', wymagane: naKonto(forma),
    pusta: naKonto(forma) ? 'Wybierz konto…' : '— bez konta —', opcje: opcjeKont(s, f.wartosci.bank_account_id) }) : ''}
    <div class="pola-w-rzedzie">
      ${pole(f, { nazwa: 'amount_gr', etykieta: 'Kwota (zł)', typ: 'kwota', wymagane: true })}
      ${pole(f, { nazwa: 'booked_on', etykieta: 'Data wpłaty', typ: 'date', wymagane: true, odswiez: true })}
    </div>`;
}

/** „Za jednostkę” – tylko dla czynszu klienta z co najmniej dwiema jednostkami. */
function poleZaJednostke(s, f) {
  const opcjeN = f.wartosci.client_id && (f.wartosci.kind ?? 'czynsz') === 'czynsz' ? opcjeNajmowKlienta(s, f.wartosci.client_id) : [];
  if (!opcjeN.length) return '';
  if (f.wartosci.rental_id && !opcjeN.some((o) => o.wartosc === f.wartosci.rental_id)) f.wartosci.rental_id = '';
  return wybor(f, { nazwa: 'rental_id', etykieta: 'Za jednostkę', opcje: opcjeN, pusta: 'Automatycznie – od najstarszej należności',
    podpowiedz: 'Wybrana jednostka: wpłata najpierw pokrywa jej należności (także przyszłe), nadwyżka – pozostałe.' });
}

/** Konto podpowiadane przy ręcznym przelewie: to, na które klient płaci (najem), inaczej jedyne konto. */
function kontoKlienta(s, klientId, forma = 'przelew') {
  const najmy = (s.indeksy.najmyKlienta.get(klientId) ?? []).filter((n) => !najemZakonczony(n, dzisiaj()));
  const zNajmu = najmy.map((n) => n.bank_account_id).find(Boolean);
  const aktywne = s.dane.bank_accounts.filter((k) => !k.archived);
  if (forma === 'fv') return zNajmu ?? aktywne.find((k) => k.invoices)?.id ?? '';
  return zNajmu ?? (aktywne.length === 1 ? aktywne[0].id : '');
}

/** Podpowiedź formy i konta po wyborze klienta (dopóki forma nie została wybrana ręcznie). */
function podpowiedzForme(s, w) {
  const forma = formaKlienta(s, w.client_id);
  if (forma && FORMY_WPLAT[forma]) w.method = forma;
  w.bank_account_id = w.method === 'gotowka' ? '' : kontoKlienta(s, w.client_id, w.method);
}

function wartosciNowejWplaty(s, dodatkowe = {}) {
  const klient = s.ui.zapytanie.klient ?? '';
  const w = { booked_on: dzisiaj(), client_id: klient, kind: 'czynsz', method: s.ui.parametr === 'przelew' ? 'przelew' : 'gotowka',
    bank_account_id: '', ...dodatkowe };
  if (klient && s.ui.parametr !== 'przelew') podpowiedzForme(s, w);
  else if (w.method !== 'gotowka' && !w.bank_account_id) w.bank_account_id = kontoKlienta(s, klient, w.method);
  return w;
}

function formularzGotowki(s, wplata) {
  const klucz = `wplaty/${s.ui.parametr}/${s.ui.akcja ?? ''}`;
  const f = stanFormularza(s, klucz, () => (wplata
    ? { booked_on: wplata.booked_on, client_id: wplata.client_id ?? '', amount_gr: kwotaDoPola(wplata.amount_gr),
      kind: wplata.kind, note: wplata.note ?? '', method: wplata.method, bank_account_id: wplata.bank_account_id ?? '',
      title: wplata.title ?? '', rental_id: wplata.rental_id ?? '', for_month: wplata.for_month ?? '' }
    : wartosciNowejWplaty(s)));
  const powrot = s.ui.zapytanie.klient ? `#/klienci/${encodeURIComponent(s.ui.zapytanie.klient)}` : '#/wplaty';
  return formularz(f, {
    nazwa: 'gotowka',
    przycisk: wplata ? 'Zapisz zmiany' : 'Dodaj wpłatę',
    drugiPrzycisk: wplata ? null : { tekst: 'Dodaj i wpisz kolejną', wartosc: 'kolejna' },
    anuluj: powrot,
    tresc: `
      ${(() => {
    const klienci = opcjeKlientow(s).map((o) => ({ id: o.wartosc, tekst: o.tekst }));
    zarejestruj('wplata', klienci);
    return poleKlienta({ id: 'f-client_id', nazwa: 'client_id', lista: 'wplata', klienci, wybrany: f.wartosci.client_id || null,
      odswiez: true, wymagane: true, blad: f.bledy.client_id, pusto: 'Wybierz klienta – wpisz nazwisko albo jednostkę i dotknij go na liście.' });
  })()}
      ${polaDanychWplaty(s, f)}
      ${naKonto(f.wartosci.method) ? `<p class="podpowiedz">Gdy potem wczytasz wyciąg z tą wpłatą, połączę ją z tym wpisem (to samo konto
        i kwota, data do 5 dni różnicy) – nie policzy się podwójnie.</p>` : ''}
      ${opcje(f, { nazwa: 'kind', legenda: 'Za co', odswiez: true,
        opcje: Object.entries(RODZAJE_GOTOWKI).map(([wartosc, tekst]) => ({ wartosc, tekst })),
        podpowiedz: 'Inny przychód (np. opłata za szkody) liczy się do przychodu, ale nie zmniejsza zaległości czynszu.' })}
      ${poleZaMiesiac(s, f)}
      ${poleZaJednostke(s, f)}
      ${uwagaDaty(s, { ...f.wartosci, kind: f.wartosci.kind ?? 'czynsz' })}
      ${f.wartosci.method !== 'gotowka' ? pole(f, { nazwa: 'title', etykieta: f.wartosci.method === 'fv' ? 'Numer faktury (opcjonalnie)'
    : 'Tytuł przelewu (opcjonalnie)', atrybuty: 'maxlength="140"' }) : ''}
      ${obszar(f, { nazwa: 'note', etykieta: 'Notatka', wiersze: 2, maks: 500 })}`,
  });
}

// ---------------------------------------------------------------------
// Starsze wpłaty klientów na FV zapisane jako przelew – oznaczenie jako FV (prośba 28.12.2026)
// ---------------------------------------------------------------------

function ekranFV(s) {
  const wplaty = wplatyDoOznaczeniaFV(s.dane, s.indeksy.najmyKlienta, dzisiaj())
    .sort((a, b) => b.booked_on.localeCompare(a.booked_on));
  if (!wplaty.length) return pustyStan('Wszystkie wpłaty klientów na FV są już oznaczone.', [{ tekst: 'Wpłaty', href: '#/wplaty' }]);
  const f = stanFormularza(s, 'wplaty/fv', () => ({ wplaty: wplaty.filter((w) => w.method !== 'gotowka').map((w) => w.id) }));
  const zaznaczone = new Set([].concat(f.wartosci.wplaty ?? []));
  const suma = wplaty.filter((w) => zaznaczone.has(w.id)).reduce((x, w) => x + w.amount_gr, 0);
  return formularz(f, {
    nazwa: 'oznacz-fv', uwaga: '', anuluj: '#/wplaty',
    przycisk: `Oznacz jako FV (${zaznaczone.size})`,
    tresc: `<p>Te wpłaty są od klientów z „Gdzie płaci: FV” albo z konta firmowego, ale zapisały się jako przelew lub gotówka, więc
        liczą się do ryczałtu i limitu VAT. Zaznaczone zmienię na FV. Saldo klientów się nie zmieni.</p>
      <p class="podpowiedz">Zmiana obejmie też kwartały, za które ryczałt jest już wpłacony. Odznacz wpłaty sprzed przejścia klienta na faktury.</p>
      ${f.bledy.wplaty ? `<p class="blad" role="alert">${esc(f.bledy.wplaty)}</p>` : ''}
      <div class="lista-wyboru">${wplaty.map((w) => `<label class="wiersz-wyboru">
        <input type="checkbox" name="wplaty" value="${esc(w.id)}" data-odswiez${zaznaczone.has(w.id) ? ' checked' : ''}>
        <span class="glowna"><strong>${esc(s.indeksy.klienci.get(w.client_id)?.name ?? w.counterparty ?? '—')}</strong>
          <span class="maly wyciszony">${formatData(w.booked_on)} · ${w.method === 'gotowka' ? 'gotówka' : esc(FORMY_WPLAT[w.method].toLowerCase())}${
  w.bank_account_id ? ` · ${esc(s.indeksy.konta.get(w.bank_account_id)?.name ?? '')}` : ''}</span></span>
        <span class="kwota">${formatZl(w.amount_gr)}</span></label>`).join('')}</div>
      <p>Razem zaznaczone: <strong class="kwota">${formatZl(suma)}</strong></p>`,
  });
}

/** „Usuń wpłatę” przy poprawianiu wpłaty wpisanej ręcznie – od razu, z „Cofnij” w komunikacie (0.25.0). */
function usuwanieGotowki() {
  return '<p><button type="button" class="link-btn" data-akcja="usun-gotowke-tak">Usuń tę wpłatę</button></p>';
}

// ---------------------------------------------------------------------
// Przypisanie przelewu do klienta (5.2: „Zapamiętaj płatnika”)
// ---------------------------------------------------------------------

/** Umowy klienta do wyboru przy kaucji: numer albo „bez numeru” + jednostki. */
function opcjeUmow(s, klientId) {
  const najmy = s.indeksy.najmyKlienta.get(klientId) ?? [];
  return [...s.indeksy.umowy.values()].filter((u) => u.client_id === klientId && !u.archived).map((u) => {
    const kody = najmy.filter((n) => n.contract_id === u.id).map((n) => s.indeksy.jednostki.get(n.unit_id)?.code)
      .filter(Boolean).sort(porownajKody);
    return { wartosc: u.id, tekst: `${u.number ? `Umowa ${u.number}` : 'Umowa bez numeru'}${kody.length ? ` (${kody.join(', ')})` : ''}` };
  });
}

/** Data i kwota z wyciągu zapisane w kluczu duplikatu (banki.kluczeDuplikatow) – ślad, gdy wpłatę poprawiono ręcznie. */
function zWyciagu(w) {
  const [, dzien, kwota] = String(w.dedup_key ?? '').split('|');
  return /^\d{4}-\d{2}-\d{2}$/.test(dzien ?? '') && /^-?\d+$/.test(kwota ?? '') ? { data: dzien, kwotaGr: Number(kwota) } : null;
}

/** Pokrycie z kaucji powstaje przy zakończeniu najmu razem z ruchem kaucji – poprawić można datę i notatkę. */
function formularzPokryciaZKaucji(f) {
  return formularz(f, {
    nazwa: 'z-kaucji', uwaga: '', przycisk: 'Zapisz zmiany', anuluj: '#/wplaty',
    tresc: `${pole(f, { nazwa: 'booked_on', etykieta: 'Data', typ: 'date', wymagane: true })}
      ${obszar(f, { nazwa: 'note', etykieta: 'Notatka', wiersze: 2, maks: 500 })}
      <p class="podpowiedz">Kwota wynika z rozliczenia kaucji przy zakończeniu najmu i zgadza się z ruchem w karcie „Kaucja”.</p>`,
  });
}

function formularzPrzypisania(s, w) {
  const f = stanFormularza(s, `wplaty/${w.id}/przypisz`, () => ({
    client_id: w.client_id ?? '', kind: w.kind, contract_id: w.contract_id ?? '', zapamietaj: 'on', label: '', note: w.note ?? '',
    rental_id: w.rental_id ?? '', for_month: w.for_month ?? '', popraw: '',
  }));
  // Pola z „Popraw kwotę…” są na ekranie tylko po zaznaczeniu – do tego czasu trzymają dane wpłaty.
  const danePol = { method: w.method, bank_account_id: w.bank_account_id ?? '', amount_gr: kwotaDoPola(Math.abs(w.amount_gr)), booked_on: w.booked_on };
  for (const [k, v] of Object.entries(danePol)) if (f.wartosci[k] === undefined || f.wartosci.popraw !== 'on') f.wartosci[k] = v;
  const zKaucji = w.method === 'kaucja';
  const popraw = f.wartosci.popraw === 'on';
  // Klient na FV: wpłata z wyciągu zapisze się jako FV (poza ryczałtem), chyba że forma jest poprawiana ręcznie.
  const staneSieFV = !popraw && !w.client_id && w.method === 'przelew' && jestMigracja020(s.dane.payments)
    && klientNaFV(s.indeksy.najmyKlienta.get(f.wartosci.client_id), dzisiaj());
  const kaucja = f.wartosci.kind === 'kaucja';
  const umowy = f.wartosci.client_id ? opcjeUmow(s, f.wartosci.client_id) : [];
  if (kaucja && umowy.length === 1 && !f.wartosci.contract_id) f.wartosci.contract_id = umowy[0].wartosc;
  const plan = f.wartosci.client_id ? planZapamietania(w, f.wartosci.client_id, s.dane.payers) : null;
  const czego = w.payer_account ? `rachunek …${w.payer_account.slice(-4)}` : `nazwę „${w.counterparty ?? ''}”`;
  let zapamietanie = '';
  if (['czynsz', 'kaucja'].includes(f.wartosci.kind) && f.wartosci.client_id) {
    if (plan?.konflikt) {
      const inny = s.indeksy.klienci.get(plan.konflikt.client_id)?.name ?? 'inny klient';
      zapamietanie = `<p class="baner">Ten ${w.payer_account ? 'rachunek' : 'nadawca'} należy do: <strong>${esc(inny)}</strong>.
        Przypiszę tylko tę wpłatę, bez zapamiętywania.</p>`;
    } else if (plan?.istnieje) {
      zapamietanie = `<p class="podpowiedz">Ten płatnik jest już zapamiętany u tego klienta.</p>`;
    } else if (plan?.wpis) {
      zapamietanie = `${przelacznik(f, { nazwa: 'zapamietaj', etykieta: `Zapamiętaj płatnika (${czego})`, odswiez: true,
        podpowiedz: 'Kolejne wpłaty od tego płatnika przypiszą się same – także te, które już czekają.' })}
        ${f.wartosci.zapamietaj === 'on' ? pole(f, { nazwa: 'label', etykieta: 'Kim jest płatnik (opcjonalnie)',
          podpowiedz: 'Np. „mąż”, „firma”, „brat”.', atrybuty: 'maxlength="40" autocomplete="off"' }) : ''}`;
    }
  }
  const konto = w.bank_account_id ? s.indeksy.konta.get(w.bank_account_id)?.name : null;
  const szczegoly = `<section class="karta"><dl class="opis-pol">
    <dt>Nadawca</dt><dd><strong>${esc(w.counterparty || '—')}</strong></dd>
    ${w.payer_account ? `<dt>Rachunek</dt><dd class="mono">${esc(formatRachunek(w.payer_account))}</dd>` : ''}
    ${w.title ? `<dt>Tytuł</dt><dd>${esc(w.title)}</dd>` : ''}
    <dt>Data</dt><dd>${formatData(w.booked_on)}${konto ? ` · ${esc(konto)}` : ''}</dd>
    <dt>Kwota</dt><dd class="kwota">${formatZl(w.amount_gr)}</dd>
    ${w.method !== 'przelew' ? `<dt>Forma</dt><dd>${esc(zKaucji ? 'pokrycie z kaucji (zakończenie najmu)' : FORMY_WPLAT[w.method])}</dd>` : ''}
    ${opisZaMiesiac(w) ? `<dt>Za miesiąc</dt><dd>${esc(opisZaMiesiac(w))}</dd>` : ''}
    ${(() => {
    const b = zWyciagu(w);
    return b && (b.kwotaGr !== w.amount_gr || b.data !== w.booked_on)
      ? `<dt>W wyciągu</dt><dd class="wyciszony">${formatZl(b.kwotaGr)} · ${formatData(b.data)} – poprawione ręcznie</dd>` : '';
  })()}
  </dl></section>`;
  if (zKaucji) return szczegoly + formularzPokryciaZKaucji(f);

  return `${szczegoly}${formularz(f, {
    nazwa: 'przypisz',
    uwaga: '',
    przycisk: 'Zapisz',
    anuluj: '#/wplaty',
    tresc: `
      ${opcje(f, { nazwa: 'kind', legenda: 'Co to za wpłata', odswiez: true,
        opcje: Object.entries(RODZAJE_PRZELEWU).map(([wartosc, tekst]) => ({ wartosc, tekst })) })}
      ${f.wartosci.kind !== 'pominieta' ? (() => {
    const klienci = opcjeKlientow(s).map((o) => ({ id: o.wartosc, tekst: o.tekst }));
    zarejestruj('przypisanie', klienci);
    return poleKlienta({ id: 'f-client_id', nazwa: 'client_id', lista: 'przypisanie', klienci, wybrany: f.wartosci.client_id || null,
      odswiez: true, wymagane: kaucja, blad: f.bledy.client_id });
  })() : ''}
      ${kaucja && f.wartosci.client_id ? (umowy.length ? wybor(f, { nazwa: 'contract_id', etykieta: 'Umowa, do której jest kaucja',
        wymagane: true, pusta: umowy.length > 1 ? 'Wybierz umowę…' : null, opcje: umowy })
        : '<p class="baner">Ten klient nie ma umowy – najpierw dodaj najem.</p>') : ''}
      ${poleZaMiesiac(s, f)}
      ${poleZaJednostke(s, f)}
      ${f.wartosci.client_id && f.wartosci.kind === 'czynsz' ? uwagaDaty(s, f.wartosci) : ''}
      ${staneSieFV ? '<p class="podpowiedz">Klient rozlicza się na faktury – zapiszę wpłatę jako FV (bez ryczałtu i limitu VAT).</p>' : ''}
      ${zapamietanie}
      ${przelacznik(f, { nazwa: 'popraw', etykieta: 'Popraw kwotę, datę, formę albo konto', odswiez: true })}
      ${popraw ? polaDanychWplaty(s, f) : ''}
      ${obszar(f, { nazwa: 'note', etykieta: 'Notatka', wiersze: 2, maks: 500 })}`,
  })}`;
}

/** Ekran po zapisie wpłaty, gdy nie ma poprzedniego: karta klienta (z ?klient=) albo lista wpłat. */
const powrotPoWplacie = (s) => (s.ui.zapytanie.klient ? `klienci/${encodeURIComponent(s.ui.zapytanie.klient)}` : 'wplaty');

export default {
  tytul(s) {
    if (s.ui.parametr === 'gotowka' || s.ui.parametr === 'przelew') return 'Nowa wpłata';
    if (s.ui.parametr === 'fv') return 'Wpłaty za faktury';
    if (s.ui.akcja === 'przypisz') return s.dane.payments.find((p) => p.id === s.ui.parametr)?.client_id ? 'Popraw wpłatę' : 'Przypisz wpłatę';
    if (s.ui.parametr) return 'Popraw wpłatę';
    return 'Wpłaty';
  },

  wstecz(s) {
    if (!s.ui.parametr) return null;
    const klient = s.ui.zapytanie.klient && s.indeksy.klienci.get(s.ui.zapytanie.klient);
    return klient ? { href: `#/klienci/${encodeURIComponent(klient.id)}`, tekst: klient.name }
      : { href: '#/wplaty', tekst: 'Wpłaty' };
  },

  render(s) {
    const { parametr } = s.ui;
    if (!parametr) return lista(s);
    if (parametr === 'gotowka' || parametr === 'przelew') return formularzGotowki(s, null);
    if (parametr === 'fv') return ekranFV(s);
    const w = s.dane.payments.find((p) => p.id === parametr);
    if (!w) return pustyStan('Nie znaleziono wpłaty.', [{ tekst: 'Wróć do wpłat', href: '#/wplaty' }]);
    if (!wplataReczna(w)) return formularzPrzypisania(s, w);
    return formularzGotowki(s, w) + usuwanieGotowki(s, w);
  },

  akcje: {
    async 'usun-gotowke-tak'(_el, ctx) {
      const s = ctx.state;
      const w = s.dane.payments.find((p) => p.id === s.ui.parametr && wplataReczna(p));
      if (!w) return;
      await zapisz(ctx, async () => {
        await ctx.db.usun('payments', w.id);
        s.dane = { ...s.dane, payments: s.dane.payments.filter((p) => p.id !== w.id) };
        ctx.scal({});   // przelicza indeksy i odświeża kopię na urządzeniu
        ctx.cofnij(`Usunięto wpłatę ${formatZl(w.amount_gr)} z ${formatData(w.booked_on)}`, [{ tabela: 'payments', wiersz: w }]);
        ctx.wroc(powrotPoWplacie(s));
      });
    },
  },

  przyZmianie: {
    /** Wybór klienta podpowiada formę i konto z „Gdzie płaci”; zmiana klienta zeruje „Za miesiąc”. */
    gotowka(nazwa, f, s) {
      const w = f.wartosci;
      if (nazwa === 'method') {
        f.formaWybrana = true;
        if (w.method !== 'gotowka' && !w.bank_account_id) w.bank_account_id = kontoKlienta(s, w.client_id, w.method);
      }
      if (nazwa === 'client_id') {
        w.for_month = '';
        if (w.client_id && !f.formaWybrana && ['gotowka', 'przelew'].includes(s.ui.parametr)) podpowiedzForme(s, w);
      }
    },
    /** Po zmianie klienta albo rodzaju „Zapamiętaj płatnika” wraca do domyślnego „włączone”. */
    przypisz(nazwa, f) {
      if (nazwa === 'client_id' || nazwa === 'kind') f.wartosci.zapamietaj = 'on';
      if (nazwa === 'client_id') Object.assign(f.wartosci, { contract_id: '', for_month: '' });
    },
  },

  formularze: {
    /** Przypisanie przelewu; przy „Zapamiętaj płatnika” – wpis w payers i dopasowanie pozostałych wpłat. */
    async przypisz(form, ctx) {
      const s = ctx.state;
      const wplata = s.dane.payments.find((p) => p.id === s.ui.parametr);
      if (!wplata) return;
      const w = wartosciFormularza(form);
      const kind = w.kind in RODZAJE_PRZELEWU ? w.kind : 'czynsz';
      const klientId = kind === 'pominieta' ? null : (w.client_id || null);
      const note = String(w.note ?? '').trim() || null;
      const umowaId = kind === 'kaucja' ? (w.contract_id || null) : null;
      const bledy = {};
      if (kind === 'kaucja' && !klientId) bledy.client_id = 'Wybierz klienta, który wpłacił kaucję.';
      else if (kind === 'kaucja' && !umowaId) bledy.contract_id = 'Wybierz umowę.';
      if (wplata.amount_gr <= 0 && kind === 'kaucja') bledy.kind = 'Kaucja musi być wpływem.';
      // „Popraw kwotę, datę, formę albo konto” – tylko gdy zaznaczone; tytuł i nadawca zostają z wyciągu.
      let dane = {};
      if (w.popraw === 'on') {
        const d = walidujDaneWplaty({ ...w, title: '' }, { konta: s.indeksy.konta, dzis: dzisiaj(), zwrot: wplata.amount_gr < 0 });
        Object.assign(bledy, d.bledy);
        const { title: _bezZmian, ...zmienione } = d.wiersz;
        dane = zmienione;
      } else if (!wplata.client_id && klientId && wplata.method === 'przelew' && jestMigracja020(s.dane.payments)
        && klientNaFV(s.indeksy.najmyKlienta.get(klientId), dzisiaj())) dane = { method: 'fv' };
      const rentalId = kind === 'czynsz' && klientId && (s.indeksy.najmyKlienta.get(klientId) ?? []).some((n) => n.id === w.rental_id)
        ? w.rental_id : null;
      if (maBledy(ctx, w, bledy)) return;
      const plan = klientId && ['czynsz', 'kaucja'].includes(kind) ? planZapamietania(wplata, klientId, s.dane.payers) : null;
      const staraKaucja = s.dane.deposits.find((d) => d.payment_id === wplata.id && d.kind === 'przyjecie');
      const zapamietaj = Boolean(plan?.wpis) && w.zapamietaj === 'on';

      await zapisz(ctx, async () => {
        const zmiany = { payments: [] };
        zmiany.payments.push(await ctx.db.zmien('payments', wplata.id, {
          ...dane, kind, client_id: klientId, contract_id: umowaId, note, ...poleNajmu(rentalId, wplata),
          ...poleMiesiaca(klientId ? zaMiesiacWplaty(w, kind) : null, wplata),
          match_method: klientId ? 'reczne' : null, match_confirmed: Boolean(klientId),
        }));
        // Kaucja przelewem = przyjęcie kaucji w umowie (deposits), powiązane z wpłatą.
        if (kind === 'kaucja') {
          const ruch = { contract_id: umowaId, kind: 'przyjecie', amount_gr: dane.amount_gr ?? wplata.amount_gr,
            method: (dane.method ?? wplata.method) === 'gotowka' ? 'gotowka' : 'przelew', on_date: dane.booked_on ?? wplata.booked_on,
            payment_id: wplata.id };
          zmiany.deposits = [staraKaucja ? await ctx.db.zmien('deposits', staraKaucja.id, ruch) : await ctx.db.wstaw('deposits', ruch)];
        } else if (staraKaucja) {
          await ctx.db.usun('deposits', staraKaucja.id);
          s.dane = { ...s.dane, deposits: s.dane.deposits.filter((d) => d.id !== staraKaucja.id) };
        }
        let dodatkowe = 0;
        if (zapamietaj) {
          const platnik = await ctx.db.wstaw('payers', {
            client_id: klientId, ...plan.wpis, label: String(w.label ?? '').trim() || null,
          });
          zmiany.payers = [platnik];
          const pasujace = pasujaceDoPlatnika(platnik, s.dane.payments, wplata.id);
          if (pasujace.length) {
            const zmienione = await ctx.db.zmienWiele('payments', pasujace.map((p) => p.id), {
              client_id: klientId, match_method: platnik.account ? 'rachunek' : 'nazwa', match_confirmed: true,
              ...(dane.method === 'fv' && w.popraw !== 'on' ? { method: 'fv' } : {}),
            });
            zmiany.payments.push(...zmienione);
            dodatkowe = zmienione.length;
          }
        }
        ctx.scal(zmiany);
        const kto = klientId ? s.indeksy.klienci.get(klientId)?.name ?? '' : '';
        ctx.toast(zapamietaj
          ? `Zapamiętano: ${plan.wpis.account ? `rachunek …${plan.wpis.account.slice(-4)}` : 'nazwa'} → ${kto}${
            dodatkowe ? ` (+${odmiana(dodatkowe, ['wpłata', 'wpłaty', 'wpłat'])})` : ''}`
          : kind === 'pominieta' ? 'Wpłata pominięta' : kind === 'kaucja' ? `Zapisano kaucję – ${kto}` : klientId ? `Przypisano do: ${kto}` : 'Zapisano');
        ctx.wroc('wplaty');
      });
    },

    /** Pokrycie z kaucji: data i notatka. */
    async 'z-kaucji'(form, ctx) {
      const s = ctx.state;
      const wplata = s.dane.payments.find((p) => p.id === s.ui.parametr && p.method === 'kaucja');
      if (!wplata) return;
      const w = wartosciFormularza(form);
      const { bledy, wiersz } = walidujDaneWplaty({ ...w, amount_gr: '1' }, { dzis: dzisiaj() });
      if (maBledy(ctx, w, bledy)) return;
      await zapisz(ctx, async () => {
        const zmiany = { payments: [await ctx.db.zmien('payments', wplata.id, { booked_on: wiersz.booked_on, note: String(w.note ?? '').trim() || null })] };
        const ruch = s.dane.deposits.find((d) => d.payment_id === wplata.id);
        if (ruch && ruch.on_date !== wiersz.booked_on) zmiany.deposits = [await ctx.db.zmien('deposits', ruch.id, { on_date: wiersz.booked_on })];
        ctx.scal(zmiany);
        ctx.toast('Zapisano zmiany');
        ctx.wroc('wplaty');
      });
    },

    /** Zaznaczone wpłaty → forma FV (jedno zapytanie). */
    async 'oznacz-fv'(form, ctx) {
      const s = ctx.state;
      const w = wartosciFormularza(form);
      const ids = [].concat(w.wplaty ?? []);
      if (maBledy(ctx, { wplaty: ids }, ids.length ? {} : { wplaty: 'Zaznacz co najmniej jedną wpłatę.' })) return;
      await zapisz(ctx, async () => {
        ctx.scal({ payments: await ctx.db.zmienWiele('payments', ids, { method: 'fv' }) });
        ctx.toast(`Oznaczono jako FV: ${odmiana(ids.length, ['wpłatę', 'wpłaty', 'wpłat'])}`);
        ctx.wroc('wplaty');
      });
    },

    async gotowka(form, ctx, ev) {
      const s = ctx.state;
      const edytowana = ['gotowka', 'przelew'].includes(s.ui.parametr) ? null : s.dane.payments.find((p) => p.id === s.ui.parametr);
      const w = wartosciFormularza(form);
      const kolejna = ev?.submitter?.value === 'kolejna';
      const { bledy, wiersz: nowy } = walidujGotowke(w, {
        klienci: s.indeksy.klienci, konta: s.indeksy.konta, najmyKlienta: s.indeksy.najmyKlienta, dzis: dzisiaj(),
      });
      if (maBledy(ctx, w, bledy)) return;
      const { rental_id: rentalId, for_month: miesiac, ...reszta } = nowy;
      const doZapisu = { ...reszta, ...poleNajmu(rentalId, edytowana), ...poleMiesiaca(miesiac, edytowana) };

      await zapisz(ctx, async () => {
        const zapisana = edytowana
          ? await ctx.db.zmien('payments', edytowana.id, doZapisu)
          : await ctx.db.wstaw('payments', doZapisu);
        ctx.scal({ payments: [zapisana] });
        const kto = s.indeksy.klienci.get(zapisana.client_id)?.name ?? '';
        const przyszla = zapisana.booked_on > dzisiaj();
        ctx.toast(`${edytowana ? 'Poprawiono' : przyszla ? 'Zaplanowano' : 'Dodano'} wpłatę ${formatZl(zapisana.amount_gr)} – ${kto}${
          przyszla ? ` (${formatData(zapisana.booked_on)})` : ''}`);
        if (kolejna) {
          // Ta sama data, nowy klient i kwota – szybkie wpisywanie kilku wpłat z zeszytu.
          s.ui.form = null;
          stanFormularza(s, `wplaty/${s.ui.parametr}/`, () => ({ booked_on: zapisana.booked_on, kind: 'czynsz',
            method: zapisana.method, bank_account_id: zapisana.bank_account_id ?? '' })).formaWybrana = true;
          ctx.render();
          document.getElementById('f-client_id')?.focus();
        } else ctx.wroc(powrotPoWplacie(s));
      });
    },
  },

  poRenderze(root, s) {
    if (!s.ui.parametr) pokazWybranyMiesiac(root);
  },
};
