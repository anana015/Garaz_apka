// Start aplikacji, router (#/ekran/parametr), render() aktywnego ekranu i obsługa zdarzeń.
// Widoki zwracają HTML i obsługują akcje; nie importują app.js – dostają kontekst (ctx).

import { state, pusteDane, ustawDane } from './state.js';
import * as db from './db.js';
import { doPrzypisania, scalDane } from './dane.js';
import { wartosciFormularza } from './formularz.js';
import { ikona, toast, toastZAkcja } from './ui.js';
import { dzisiaj, esc, kluczMiesiaca } from './utils.js';

import pulpit from './views/pulpit.js';
import wplaty from './views/wplaty.js';
import klienci from './views/klienci.js';
import jednostki from './views/jednostki.js';
import raporty from './views/raporty.js';
import zadaniaWidok from './views/zadania.js';
import { oznaczZadanie, pilneZadania } from './zadania.js';
import { doZrobienia } from './views/dozrobienia.js';
import importWidok from './views/import.js';
import ustawienia from './views/ustawienia.js';
import najmy from './views/najmy.js';
import koszty from './views/koszty.js';
import bramy from './views/bramy.js';
import stawki from './views/stawki.js';
import prad from './views/prad.js';
import szukaj from './views/szukaj.js';
import przypomnienia from './views/przypomnienia.js';
import kreator from './views/kreator.js';
import promocjaBoxow from './views/promocjaBoxow.js';
import { instaluj as instalujWyborKlienta } from './wyborKlienta.js';
import { biezacyKreator, powrotDoKreatora, ustawKreator } from './kreator.js';
import { nowaHistoria, poprzedni, poZapisie, przejdz, wczytajHistorie, zapamietaj, zapiszHistorie } from './historia.js';
import logowanie from './views/logowanie.js';

// najmy: formularze najmu (nowy, stawka, koniec, korekta, podwyżka) – bez własnej zakładki.
const EKRANY = {
  pulpit, wplaty, klienci, zadania: zadaniaWidok, jednostki, raporty, import: importWidok, ustawienia, najmy, koszty, bramy, stawki, prad,
  szukaj, przypomnienia, kreator, 'promocja-boxow': promocjaBoxow,
};

/** Menu przycisku „+” (0.24.0): najczęstsze czynności z każdego ekranu bez formularza. */
const SZYBKIE_AKCJE = [
  { tekst: 'Wpłata', href: '#/wplaty/gotowka' },
  { tekst: 'Nowy klient – krok po kroku', href: '#/kreator/klient' },
  { tekst: 'Nowy najem', href: '#/najmy/nowy' },
  { tekst: 'Koszt', href: '#/koszty/nowy' },
  { tekst: 'Notatka lub zadanie', href: '#/szukaj?cel=notatka' },
  { tekst: 'Przypomnienia o płatności', href: '#/przypomnienia' },
  { tekst: 'Miesięczny przegląd', href: '#/kreator/miesiac' },
];
const ZAKLADKI = [
  { id: 'pulpit', tekst: 'Pulpit' },
  { id: 'wplaty', tekst: 'Wpłaty' },
  { id: 'klienci', tekst: 'Klienci' },
  { id: 'zadania', tekst: 'Zadania' },
  { id: 'jednostki', tekst: 'Jednostki' },
  { id: 'raporty', tekst: 'Raporty' },
];

const $ = (id) => document.getElementById(id);

/** Dopisuje zapisane wiersze do stanu i przelicza indeksy (bez pobierania wszystkiego od nowa). */
function scal(zmiany) {
  ustawDane(scalDane(state.dane, zmiany));
  if (state.uzytkownik && !state.podglad) db.zapiszLokalnie(state.uzytkownik, state.dane);
}

/**
 * Zamiast ekranu potwierdzenia (0.25.0): po usunięciu komunikat z „Cofnij”, który wstawia usunięte wiersze z powrotem
 * (te same id, w odwrotnej kolejności – najpierw to, do czego inne się odwołują). usuniete: [{ tabela, wiersz }].
 */
function cofnij(tekst, usuniete) {
  toastZAkcja(tekst, 'Cofnij', async () => {
    try {
      const zmiany = {};
      for (const { tabela, wiersz } of [...usuniete].reverse()) {
        const { user_id: _wlasciciel, ...bezWlasciciela } = wiersz;   // user_id ustawia baza (auth.uid())
        (zmiany[tabela] ??= []).push(await db.wstaw(tabela, bezWlasciciela));
      }
      scal(zmiany);
      toast('Przywrócono');
      render();
    } catch (e) {
      toast(`Nie udało się przywrócić: ${e.message}`);
    }
  });
}

/** Kontekst przekazywany do akcji widoków. */
const ctx = { state, render, toast, cofnij, db, odswiez: wczytajDane, nawiguj, wroc, scal };

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

/** #/ekran/parametr/akcja?klucz=wartosc → { ekran, parametr, akcja, zapytanie }. */
function czytajAdres() {
  const [sciezka, zapytanie = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [ekran = 'pulpit', parametr = null, akcja = null] = sciezka.split('/')
    .filter(Boolean).map(decodeURIComponent);
  if (!EKRANY[ekran]) return { ekran: 'pulpit', parametr: null, akcja: null, zapytanie: {} };
  return { ekran, parametr, akcja, zapytanie: Object.fromEntries(new URLSearchParams(zapytanie)) };
}

/**
 * Formularz otwarty z kreatora (adres jest jednym z kroków) po zapisie wraca do kreatora zamiast na swój ekran.
 * Dotyczy tylko zapisu formularza (state.ui.form), nie zwykłych przejść.
 */
function zKreatora(sciezka) {
  if (state.ui.ekran === 'kreator' || !state.ui.form) return sciezka;
  const k = biezacyKreator();
  if (!k?.sciezki?.includes(location.hash.split('?')[0])) return sciezka;
  return powrotDoKreatora(k, sciezka) ?? sciezka;
}

/** Historia ekranów (js/historia.js) i zamiar bieżącego przejścia: zastąpienie ekranu, wejście z paska zakładek. */
let historia = nowaHistoria('');
let przejscie = {};

/** Przejście na inny ekran. Z formularza (po zapisie) nowy ekran zastępuje formularz – „wstecz” do niego nie wraca. */
function nawiguj(sciezka) {
  const cel = `#/${zKreatora(sciezka)}`;
  if (location.hash === cel) {
    state.ui.form = null;   // ten sam adres nie wywoła hashchange – formularz zaczyna od nowa ręcznie
    render();
  } else if (state.ui.form) zastapEkran(cel);
  else location.hash = cel;
}

function zastapEkran(cel) {
  const jak = poZapisie(historia, cel);
  if (jak === 'zastap') {
    przejscie = { zastap: true };
    location.replace(cel);
    return;
  }
  przejscie = jak === 'wroc' ? {} : { potem: cel };
  history.back();
}

/** Po zapisie formularza otwieranego z różnych miejsc: poprzedni ekran, a gdy go nie ma – sciezka. */
function wroc(sciezka) {
  const kreator = zKreatora(sciezka);
  const p = poprzedni(historia);
  if (kreator !== sciezka || !p || p.formularz) nawiguj(sciezka);
  else history.back();
}

/** Nowy adres w historii ekranów. Zwraca wpis, do którego się wróciło, albo null (nowy ekran). */
function zapiszPrzejscie() {
  const { zastap = false, korzen = false } = przejscie;
  przejscie = {};
  historia = zapamietaj(historia, { y: window.scrollY, edycja: state.ui.edycja });
  const w = przejdz(historia, { adres: location.hash, nrWpisu: history.state?.najemNr ?? null, zastap, korzen });
  historia = w.historia;
  if (!w.powrot) history.replaceState({ najemNr: historia.nr }, '');
  return w.powrot ? historia.lista[historia.nr] : null;
}

function poZmianieAdresu() {
  menuPlus(false);
  const zmiana = location.hash !== state.ui.adres;
  const { potem } = przejscie;
  const wpis = zmiana ? zapiszPrzejscie() : null;
  if (potem && potem !== location.hash) {
    przejscie = { zastap: true };
    location.replace(potem);   // ten sam ekran z innym zapytaniem, np. karta klienta po dodaniu najmu
    state.ui.adres = null;
    return;
  }
  Object.assign(state.ui, czytajAdres(), { adres: location.hash });
  if (zmiana) {
    state.ui.form = null;                             // formularz zaczyna od nowa po każdym wejściu
    state.ui.edycja = Boolean(wpis?.edycja);          // tryb edycji dotyczy jednego ekranu; po powrocie taki jak był
    // Miesiąc spoza listy (np. przyszły, wybrany w Wpłatach) nie przechodzi na inne ekrany.
    if (state.ui.ekran !== 'wplaty' && state.ui.miesiac > kluczMiesiaca(dzisiaj())) state.ui.miesiac = kluczMiesiaca(dzisiaj());
  }
  render();
  if (zmiana) {
    window.scrollTo(0, wpis?.y ?? 0);
    // Czytnik ekranu ogłasza nowy ekran – chyba że widok sam ustawił fokus w polu (np. wyszukiwarka).
    if (!document.activeElement?.matches?.('#widok input')) $('tytul').focus({ preventScroll: true });
  }
}

// ---------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------

/** Pasek zakładek budowany raz; render() zmienia tylko aria-current i liczniki. */
function zbudujPowloke() {
  $('zakladki').innerHTML = `<div class="marka"><img src="icons/icon.svg" alt="" width="28" height="28">Najem magazynów</div>`
    + ZAKLADKI.map((z) => `
    <a href="#/${z.id}" data-zakladka="${z.id}">${ikona(z.id)}<span>${z.tekst}</span>
      <span class="licznik" hidden></span></a>`).join('');
  $('przycisk-szukaj').innerHTML = ikona('szukaj');
  $('przycisk-import').innerHTML = ikona('import');
  $('menu-plus').innerHTML = SZYBKIE_AKCJE.map((a) => `<li><a href="${a.href}">${esc(a.tekst)}</a></li>`).join('');
  $('przycisk-plus').innerHTML = `${ikona('plus', 26)}<span class="sr-only">Dodaj</span>`;
  $('przycisk-ustawienia').innerHTML = ikona('ustawienia');
}

/** Liczniki w czerwonym kółku (12.1) z opisem dla czytnika ekranu. */
function liczniki() {
  return {
    wplaty: { n: doPrzypisania(state.dane.payments, state.dane.settings?.settled_through ?? null).length, opis: 'do przypisania' },
    zadania: {
      n: pilneZadania(state.dane.client_notes, dzisiaj()) + doZrobienia(state, dzisiaj()).filter((x) => x.pilnosc <= 1).length,
      opis: 'spraw pilnych i na dziś',
    },
  };
}

function renderPowloka(widok) {
  const naZakladce = ZAKLADKI.some((z) => z.id === state.ui.ekran);
  // Ekran bez własnej zakładki wskazuje nadrzędną, np. formularz najmu otwarty z karty klienta → „Klienci”.
  const zakladka = (typeof widok.zakladka === 'function' ? widok.zakladka(state) : widok.zakladka) ?? state.ui.ekran;
  const l = liczniki();
  for (const a of $('zakladki').querySelectorAll('a')) {
    const id = a.dataset.zakladka;
    // „page” na samej zakładce, „true” na szczegółach w jej obrębie (np. karta klienta) – podświetlenie zostaje.
    if (id !== zakladka) a.removeAttribute('aria-current');
    else a.setAttribute('aria-current', state.ui.parametr || id !== state.ui.ekran ? 'true' : 'page');
    const licznik = a.querySelector('.licznik');
    const n = l[id]?.n ?? 0;
    licznik.hidden = n === 0;
    licznik.innerHTML = n ? `${n}<span class="sr-only"> ${l[id].opis}</span>` : '';
  }
  // Ekrany Import i Ustawienia oraz szczegóły mają „‹ [ekran nadrzędny]” (12.1)
  // Strzałka prowadzi do poprzedniego ekranu; bez historii (odświeżenie, link) – do ekranu nadrzędnego.
  const poprz = poprzedni(historia);
  const wstecz = poprz ? { href: poprz.adres, tekst: poprz.tytul ?? 'Wstecz' }
    : widok.wstecz?.(state) ?? (naZakladce || widok.zakladka ? null : { href: '#/pulpit', tekst: 'Pulpit' });
  $('wstecz').hidden = !wstecz;
  if (wstecz) {
    $('wstecz').href = wstecz.href;
    $('wstecz').innerHTML = `${ikona('wstecz', 20)}<span>${esc(wstecz.tekst)}</span>`;
  }
  const tytul = widok.tytul(state);
  $('tytul').textContent = tytul;
  if (!state.ladowanie) historia = zapamietaj(historia, { tytul });
  document.title = `${tytul} · Najem magazynów`;
}

/** Menu „+”: otwarte / zamknięte (aria-expanded), fokus na pierwszej pozycji po otwarciu. */
function menuPlus(otworz) {
  const btn = $('przycisk-plus');
  btn.setAttribute('aria-expanded', String(otworz));
  $('menu-plus').hidden = !otworz;
  if (otworz) $('menu-plus').querySelector('a')?.focus();
}

function banery() {
  const b = [];
  const k = state.ui.ekran !== 'kreator' ? biezacyKreator() : null;
  if (k) {
    b.push(`<div class="baner kreator-baner" role="note"><span>Kreator: <strong>${esc(k.nazwa)}</strong></span>
      <span class="pasek-akcji"><a class="przycisk maly" href="${esc(k.href)}">Wróć do kreatora</a>
      <button type="button" class="link-btn maly" data-akcja="zakoncz-kreator">Zamknij</button></span></div>`);
  }
  if (state.podglad) {
    b.push(`<div class="baner ostrzezenie" role="note"><span><strong>Tryb podglądu.</strong>
      Brak konfiguracji Supabase w js/config.js – dane nie są pobierane ani zapisywane.</span></div>`);
  }
  if (state.zKopii) {
    b.push(`<div class="baner ostrzezenie" role="status"><span>${state.offline ? 'Brak internetu.' : 'Brak połączenia z serwerem.'}
      Widzisz dane zapisane na tym urządzeniu ${esc(znacznikCzasu(state.zKopii))} – tylko do odczytu.
      <button type="button" class="link-btn" data-akcja="ponow">Spróbuj ponownie</button></span></div>`);
  } else if (state.offline) {
    b.push('<div class="baner ostrzezenie" role="status">Brak internetu. Widzisz ostatnio pobrane dane; zmiany wymagają połączenia.</div>');
  }
  if (state.blad) {
    b.push(`<div class="baner blad" role="alert"><span>${esc(state.blad)}
      <button type="button" class="link-btn" data-akcja="ponow">Spróbuj ponownie</button></span></div>`);
  }
  return b.join('');
}

export function render() {
  const faza = state.faza;
  $('start').hidden = faza !== 'start';
  $('ekran-logowania').hidden = faza !== 'logowanie';
  $('app').hidden = faza !== 'aplikacja';

  if (faza === 'logowanie') {
    $('ekran-logowania').innerHTML = logowanie.render(state);
    return;
  }
  if (faza !== 'aplikacja') return;

  const widok = EKRANY[state.ui.ekran];
  const main = $('widok');

  // Zapamiętaj fokus i kursor (np. w polu wyszukiwania), bo innerHTML podmienia elementy.
  const aktywny = document.activeElement;
  const fokus = aktywny?.id && main.contains(aktywny)
    ? { id: aktywny.id, start: aktywny.selectionStart, koniec: aktywny.selectionEnd } : null;

  renderPowloka(widok);
  main.innerHTML = state.ladowanie
    ? '<div class="ladowanie" role="status">Pobieranie danych…</div>'
    : banery() + widok.render(state);

  if (fokus) {
    const el = document.getElementById(fokus.id);
    if (el) {
      el.focus({ preventScroll: true });
      if (fokus.start != null && el.setSelectionRange) el.setSelectionRange(fokus.start, fokus.koniec);
    }
  }
  widok.poRenderze?.(main, state);
  // Przycisk „+” tylko na ekranach bez formularza (nie zasłania „Zapisz”) i bez podglądu danych z kopii.
  const formularz = Boolean(main.querySelector('form[data-formularz]'));
  $('szybkie').hidden = formularz || state.ladowanie;
  historia = zapamietaj(historia, { formularz });
  zapiszHistorie(historia);
  if (formularz) menuPlus(false);
}

// ---------------------------------------------------------------------
// Zdarzenia (delegacja: jeden nasłuchiwacz na dokument)
// ---------------------------------------------------------------------

function aktywnyWidok() {
  return state.faza === 'logowanie' ? logowanie : EKRANY[state.ui.ekran];
}

/** Akcje wspólne dla wszystkich widoków. */
const AKCJE_WSPOLNE = {
  'zadanie-zrobione': (el) => oznaczZadanie(el, ctx),
  /** „Edytuj” / „Gotowe”: pokazuje albo chowa rzadziej używane opcje ekranu. */
  'tryb-edycji'() {
    state.ui.edycja = !state.ui.edycja;
    render();
    document.querySelector('#widok [data-akcja="tryb-edycji"]')?.focus();
  },
  filtr(el) {
    state.ui.filtry[state.ui.ekran] = el.dataset.wartosc;
    render();
  },
  miesiac(el) {
    state.ui.miesiac = el.dataset.wartosc;
    render();
  },
  /** Przejście na ekran z ustawionym filtrem, np. pasek „N wpłat czeka na przypisanie”. */
  idz(el) {
    const { ekran, filtr } = el.dataset;
    if (filtr) state.ui.filtry[ekran] = filtr;
    nawiguj(ekran);
  },
  ponow() {
    wczytajDane();
  },
  /** Koniec pracy z kreatorem: znika pasek „Wróć do kreatora”; data-href – dokąd przejść. */
  'zakoncz-kreator'(el) {
    ustawKreator(null);
    if (el.dataset.href) zastapEkran(el.dataset.href);
    else render();
  },
  /** „Usuń” przy wybranym pliku w formularzu (formularz.plik). */
  'usun-plik'(el) {
    const f = state.ui.form;
    const form = el.closest('form');
    if (!f || !form) return;
    f.wartosci = wartosciFormularza(form);
    delete f.pliki[el.dataset.pole];
    delete f.bledy[el.dataset.pole];
    render();
    document.getElementById(`f-${el.dataset.pole}`)?.focus();
  },
};

function poKliknieciu(ev) {
  // Przycisk „+” i jego menu (poza widokiem, więc przed delegacją akcji widoków)
  if (ev.target.closest('#przycisk-plus')) {
    menuPlus($('przycisk-plus').getAttribute('aria-expanded') !== 'true');
    return;
  }
  if (!ev.target.closest('#menu-plus')) menuPlus(false);
  // Strzałka „‹”, „Anuluj” i linki do poprzedniego ekranu cofają (z przewinięciem i trybem edycji), a nie otwierają go od nowa.
  const link = ev.target.closest('a[href^="#/"]');
  const poprz = poprzedni(historia);
  if (link && poprz && !link.dataset.zakladka && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey
    && (link.id === 'wstecz' || link.classList.contains('link-anuluj') || link.getAttribute('href') === poprz.adres)) {
    ev.preventDefault();
    history.back();
    return;
  }
  // Klik w zakładkę: zamyka szczegóły, czyści filtr i wyszukiwanie, przewija na górę (12.1)
  const zakladka = ev.target.closest('[data-zakladka]');
  if (zakladka) {
    const id = zakladka.dataset.zakladka;
    delete state.ui.filtry[id];
    delete state.ui.szukaj[id];
    state.ui.edycja = false;
    ustawKreator(null);   // przejście na zakładkę kończy pracę z kreatorem
    if (location.hash === `#/${id}`) {
      ev.preventDefault();
      render();
      window.scrollTo(0, 0);
    } else przejscie = { korzen: true };   // zakładka zaczyna nową ścieżkę – bez strzałki do poprzedniej
    return;
  }
  const el = ev.target.closest('[data-akcja]');
  if (!el || el.getAttribute('aria-disabled') === 'true') return;
  const nazwa = el.dataset.akcja;
  const akcja = aktywnyWidok().akcje?.[nazwa] ?? AKCJE_WSPOLNE[nazwa];
  if (akcja) {
    ev.preventDefault();
    akcja(el, ctx, ev);
  }
}

function poWpisaniu(ev) {
  const el = ev.target;
  if (el.dataset?.pole === 'szukaj') {
    state.ui.szukaj[state.ui.ekran] = el.value;
    render();
  }
}

/**
 * Zmiana pola:
 *  - data-zmiana="akcja" → widok.zmiany[akcja] (np. wybór pliku z danymi startowymi);
 *  - <input type="file"> w formularzu → plik zapamiętany w state.ui.form.pliki (przerysowanie czyści pole);
 *  - pole z data-odswiez → wartości zapamiętane, widok.przyZmianie[formularz] może podpowiedzieć inne pola,
 *    ekran przerysowany (np. stawka z cennika po wyborze jednostki).
 */
function poZmianie(ev) {
  const el = ev.target;
  const widok = aktywnyWidok();
  if (el.dataset?.zmiana) {
    widok.zmiany?.[el.dataset.zmiana]?.(el, ctx, ev);
    return;
  }
  const form = el.closest?.('form[data-formularz]');
  const f = state.ui.form;
  if (!form || !f) return;
  if (el.type === 'file') {
    f.wartosci = wartosciFormularza(form);
    f.pliki[el.name] = el.files?.[0] ?? null;
    if (!f.pliki[el.name]) delete f.pliki[el.name];
    widok.przyZmianie?.[form.dataset.formularz]?.(el.name, f, state);
    render();
    return;
  }
  if (el.dataset?.odswiez === undefined) return;
  const poprzednie = f.wartosci;
  f.wartosci = wartosciFormularza(form);
  widok.przyZmianie?.[form.dataset.formularz]?.(el.name, f, state, poprzednie);
  odlozRender();
}

/**
 * Przerysowanie po zmianie pola dopiero, gdy skończy się dotknięcie albo naciśnięcie klawisza (0.28.0). Zmiana pola zgłasza
 * się w trakcie dotykania następnego elementu – przerysowanie w tym momencie podmieniało ten element i dotknięcie
 * przepadało (trzeba było dotknąć drugi raz, np. „Zapisz” albo kolejne pole).
 */
let wcisniete = false;
let doPrzerysowania = false;
let zegarWcisniecia = null;
function przerysujOdlozone() {
  if (!doPrzerysowania || wcisniete) return;
  doPrzerysowania = false;
  render();
}
function odlozRender() {
  doPrzerysowania = true;
  if (!wcisniete) setTimeout(przerysujOdlozone, 0);
}
function puszczone() {
  clearTimeout(zegarWcisniecia);
  wcisniete = false;
  przerysujOdlozone();
}
function poWcisnieciu(ev) {
  if (ev.type === 'keydown' && ev.key !== 'Enter' && ev.key !== 'Tab') return;
  wcisniete = true;
  clearTimeout(zegarWcisniecia);
  zegarWcisniecia = setTimeout(puszczone, 500);   // lista rozwijana albo okno systemowe potrafi połknąć puszczenie
}
function poPuszczeniu() {
  if (wcisniete) setTimeout(puszczone, 30);   // najpierw kliknięcie, potem przerysowanie
}

function poWyslaniu(ev) {
  const form = ev.target.closest('form[data-formularz]');
  const obsluga = form && aktywnyWidok().formularze?.[form.dataset.formularz];
  if (obsluga) {
    ev.preventDefault();
    obsluga(form, ctx, ev);
  }
}

/** Esc zamyka menu „+”; „/” poza polem tekstowym otwiera wyszukiwarkę (komputer). */
function poKlawiszu(ev) {
  if (ev.key === 'Escape' && $('przycisk-plus').getAttribute('aria-expanded') === 'true') {
    menuPlus(false);
    $('przycisk-plus').focus();
    return;
  }
  const t = ev.target;
  const wPolu = t.closest?.('input, textarea, select, [contenteditable="true"]');
  if (ev.key === '/' && !wPolu && !ev.ctrlKey && !ev.metaKey && !ev.altKey && state.faza === 'aplikacja') {
    ev.preventDefault();
    if (state.ui.ekran === 'szukaj') document.getElementById('szukaj-globalne')?.focus();
    else nawiguj('szukaj');
  }
}

// ---------------------------------------------------------------------
// Dane i sesja
// ---------------------------------------------------------------------

/** „11.11.2026, 08:15” – kiedy zapisano kopię lokalną. */
function znacznikCzasu(iso) {
  return new Date(iso).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' });
}

/** Dane z kopii na urządzeniu (tryb offline, tylko odczyt). Zwraca true, gdy kopia należy do tego użytkownika. */
async function zKopiiLokalnej(userId = null) {
  const k = await db.wczytajLokalnie();
  if (!k?.dane || (userId && k.userId !== userId)) return false;
  ustawDane(k.dane);
  state.zKopii = k.zapisano;
  if (!state.uzytkownik) state.uzytkownik = { id: k.userId, email: k.email };
  return true;
}

async function wczytajDane() {
  if (state.podglad || !state.uzytkownik) return;
  state.ladowanie = true;
  state.blad = null;
  render();
  try {
    await db.zapewnijUstawienia(state.uzytkownik.id);
    ustawDane(await db.pobierzWszystko());
    state.zKopii = null;
    db.zapiszLokalnie(state.uzytkownik, state.dane);
  } catch (e) {
    // Brak połączenia: ostatnio pobrane dane z urządzenia. Inne błędy (np. sesja) – komunikat.
    const siec = state.offline || /fetch|network|połączenia/i.test(e.message);
    if (!siec || !await zKopiiLokalnej(state.uzytkownik.id)) state.blad = e.message;
  } finally {
    state.ladowanie = false;
    render();
  }
}

async function poZmianieSesji(sesja) {
  const user = sesja?.user ?? null;
  if (user?.id === state.uzytkownik?.id && state.faza !== 'start') return;   // np. odświeżenie tokenu
  if (!user) {
    if (state.faza === 'logowanie') return;   // nie kasuj wpisywanego formularza
    db.wyczyscLokalnie();                      // wylogowanie: dane klientów nie zostają na urządzeniu
    historia = nowaHistoria(location.hash);
    zapiszHistorie(null);
    state.uzytkownik = null;
    state.zKopii = null;
    ustawDane(pusteDane());
    state.faza = 'logowanie';
    render();
    return;
  }
  state.uzytkownik = { id: user.id, email: user.email };
  state.faza = 'aplikacja';
  await wczytajDane();
}

function rejestrujServiceWorker() {
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker:', e));
}

async function start() {
  zbudujPowloke();
  document.addEventListener('click', poKliknieciu);
  document.addEventListener('input', poWpisaniu);
  document.addEventListener('change', poZmianie);
  document.addEventListener('submit', poWyslaniu);
  document.addEventListener('keydown', poKlawiszu);
  document.addEventListener('mousedown', poWcisnieciu, true);
  document.addEventListener('keydown', poWcisnieciu, true);
  document.addEventListener('mouseup', poPuszczeniu, true);
  document.addEventListener('keyup', poPuszczeniu, true);
  instalujWyborKlienta();
  window.addEventListener('hashchange', poZmianieAdresu);
  window.addEventListener('online', () => {
    state.offline = false;
    if (state.zKopii) wczytajDane();   // wróciło połączenie – pobierz aktualne dane
    else render();
  });
  window.addEventListener('offline', () => { state.offline = true; render(); });

  // Po odświeżeniu strony historia ekranów wraca z sessionStorage, jeśli zgadza się z historią przeglądarki.
  if (!location.hash) history.replaceState(null, '', '#/pulpit');
  history.scrollRestoration = 'manual';
  const zapisana = wczytajHistorie();
  const nrWpisu = history.state?.najemNr;
  historia = zapisana?.lista[nrWpisu]?.adres === location.hash ? { ...zapisana, nr: nrWpisu } : nowaHistoria(location.hash);
  history.replaceState({ najemNr: historia.nr }, '');

  Object.assign(state.ui, czytajAdres(), { adres: location.hash });
  rejestrujServiceWorker();

  if (!db.skonfigurowano()) {
    state.podglad = true;
    state.faza = 'aplikacja';
    render();
    return;
  }
  try {
    await poZmianieSesji(await db.pobierzSesje());
    await db.nasluchujSesji(poZmianieSesji);
  } catch (e) {
    // Start bez internetu (np. nie da się odświeżyć sesji): pokaż dane z urządzenia, jeśli są.
    if (await zKopiiLokalnej()) {
      state.faza = 'aplikacja';
      render();
      return;
    }
    state.faza = 'logowanie';
    state.blad = e.message;
    render();
  }
}

start();
