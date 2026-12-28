// Historia ekranów (js/historia.js): strzałka wraca do poprzedniego ekranu, formularz po zapisie nie zostaje w historii.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nowaHistoria, poprzedni, poZapisie, przejdz, zapamietaj } from '../js/historia.js';

const idz = (h, adres, z = {}) => przejdz(h, { adres, ...z }).historia;

test('strzałka: poprzedni ekran, a po wejściu z zakładki – brak', () => {
  let h = nowaHistoria('#/pulpit');
  assert.equal(poprzedni(h), null);
  h = idz(h, '#/klienci/k1');
  h = zapamietaj(h, { tytul: 'Jan Nowak', y: 300, edycja: true });
  h = idz(h, '#/klienci/k1/saldo');
  assert.equal(poprzedni(h).tytul, 'Jan Nowak');
  h = idz(h, '#/wplaty', { korzen: true });
  assert.equal(poprzedni(h), null);
});

test('powrót (numer wpisu z przeglądarki) przywraca przewinięcie i tryb edycji; nowe przejście ucina dalsze wpisy', () => {
  let h = zapamietaj(idz(nowaHistoria('#/klienci'), '#/klienci/k1'), { y: 300, edycja: true });
  h = idz(h, '#/najmy/r1/stawka');
  const w = przejdz(h, { adres: '#/klienci/k1', nrWpisu: 1 });
  assert.equal(w.powrot, true);
  assert.deepEqual([w.historia.nr, w.historia.lista[1].y, w.historia.lista[1].edycja], [1, 300, true]);
  const dalej = przejdz(w.historia, { adres: '#/zadania' }).historia;
  assert.deepEqual(dalej.lista.map((x) => x.adres), ['#/klienci', '#/klienci/k1', '#/zadania']);
  // Numer z innej historii (np. po odświeżeniu) nie pasuje do adresu – to nowy ekran.
  assert.equal(przejdz(h, { adres: '#/raporty', nrWpisu: 1 }).powrot, false);
});

test('po zapisie formularza: powrót, powrót z innym zapytaniem albo zastąpienie', () => {
  const h = idz(idz(nowaHistoria('#/klienci'), '#/klienci/k1'), '#/najmy/nowy?klient=k1');
  assert.equal(poZapisie(h, '#/klienci/k1'), 'wroc');
  assert.equal(poZapisie(h, '#/klienci/k1?nowy=r9'), 'wroc-i-zastap');
  assert.equal(poZapisie(h, '#/jednostki'), 'zastap');
  const z = przejdz(h, { adres: '#/jednostki', zastap: true }).historia;
  assert.deepEqual(z.lista.map((x) => x.adres), ['#/klienci', '#/klienci/k1', '#/jednostki']);
});
