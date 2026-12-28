// Historia ekranów (0.28.0): strzałka „‹”, „Anuluj” i powrót po zapisie prowadzą do ekranu, z którego się przyszło,
// a nie zawsze do ekranu nadrzędnego. Lista odpowiada wpisom historii przeglądarki (numer wpisu w history.state.najemNr),
// więc strzałka w aplikacji, przycisk „wstecz” przeglądarki i przesunięcie palcem na iPhonie działają tak samo.
// Czyste funkcje (tests/historia.test.js); zdarzeniami zajmuje się app.js.
//
// Wpis: { adres, tytul, y (przewinięcie), edycja (tryb „Edytuj”), korzen (wejście z paska zakładek), formularz }

const KLUCZ = 'najem.historia';

export const nowaHistoria = (adres) => ({ nr: 0, lista: [{ adres, korzen: true }] });

/**
 * Nowy stan po zmianie adresu.
 * @param {{ nr: number, lista: Array }} h
 * @param {{ adres: string, nrWpisu?: number|null, zastap?: boolean, korzen?: boolean }} z nrWpisu – numer z historii
 *   przeglądarki (jest tylko przy cofnięciu / ponowieniu); zastap – ekran zastępuje bieżący (np. po zapisie formularza)
 * @returns {{ historia: object, powrot: boolean }} powrot – ekran już był (przywróć przewinięcie i tryb edycji)
 */
export function przejdz(h, { adres, nrWpisu = null, zastap = false, korzen = false }) {
  if (nrWpisu != null && h.lista[nrWpisu]?.adres === adres) return { historia: { ...h, nr: nrWpisu }, powrot: true };
  const nr = zastap ? h.nr : h.nr + 1;
  const wpis = { adres, korzen: zastap ? Boolean(h.lista[h.nr]?.korzen) : korzen };
  return { historia: { nr, lista: [...h.lista.slice(0, nr), wpis] }, powrot: false };
}

/** Uzupełnia bieżący wpis (tytuł, przewinięcie, tryb edycji). */
export function zapamietaj(h, zmiany) {
  const lista = [...h.lista];
  lista[h.nr] = { ...lista[h.nr], ...zmiany };
  return { ...h, lista };
}

/** Poprzedni ekran albo null (początek pracy albo wejście z paska zakładek – tam zaczyna się nowa ścieżka). */
export function poprzedni(h) {
  if (h.lista[h.nr]?.korzen) return null;
  return h.lista[h.nr - 1] ?? null;
}

const sciezka = (adres) => adres.split('?')[0];

/**
 * Dokąd przejść po zapisie formularza, żeby formularz nie został w historii:
 *  'wroc'          – cel to poprzedni ekran,
 *  'wroc-i-zastap' – ten sam ekran z innym zapytaniem (np. karta klienta z ?nowy=…),
 *  'zastap'        – inny ekran w miejsce formularza.
 */
export function poZapisie(h, cel) {
  const p = poprzedni(h);
  if (p?.adres === cel) return 'wroc';
  return p && sciezka(p.adres) === sciezka(cel) ? 'wroc-i-zastap' : 'zastap';
}

export function wczytajHistorie() {
  try {
    const h = JSON.parse(sessionStorage.getItem(KLUCZ));
    return Array.isArray(h?.lista) && h.lista[h.nr] ? h : null;
  } catch {
    return null;
  }
}

/** Tylko na czas karty przeglądarki; null (wylogowanie) usuwa – tytuły ekranów zawierają nazwiska klientów. */
export function zapiszHistorie(h) {
  try {
    if (h) sessionStorage.setItem(KLUCZ, JSON.stringify(h));
    else sessionStorage.removeItem(KLUCZ);
  } catch { /* tryb prywatny – historia działa do odświeżenia strony */ }
}
