-- 020 (wersja 0.28.0). Uruchomić w Supabase → SQL Editor po 019 (ponowne uruchomienie nic nie psuje).
-- Prośby z 28.12.2026:
--  * payments.method: nowe formy wpłaty „blik” i „fv” (faktura). FV nie wchodzi do liczników ryczałtu ani limitu VAT.
--  * payments.for_month – „Za miesiąc”: pierwszy dzień miesiąca, którego dotyczy wpłata (null = automatycznie,
--    od najstarszej należności). Dzięki temu wpłata z 28.09 za październik liczy się do października, mimo że
--    wszystko do 30.09 jest oznaczone jako rozliczone.
--  * bank_accounts.invoices – konto firmowe: wpłaty z wyciągu zapisują się jako FV.
--  * bank „erste” na liście banków (oraz „millennium”, którego brakowało w ograniczeniu z 001).
-- Nowe kolumny dopuszczają null, więc starsze kopie zapasowe wczytują się bez zmian (wczytaj_kopie).
-- Istniejące wpłaty się nie zmieniają.

do $$
declare
  o record;
begin
  -- Ograniczenia listy form wpłaty i listy banków, niezależnie od nazwy.
  for o in select conname, conrelid::regclass as tabela from pg_constraint
           where contype = 'c' and (
             (conrelid = 'public.payments'::regclass and pg_get_constraintdef(oid) like '%gotowka%')
             or (conrelid = 'public.bank_accounts'::regclass and pg_get_constraintdef(oid) like '%alior%'))
  loop
    execute format('alter table %s drop constraint %I', o.tabela, o.conname);
  end loop;
end $$;

alter table public.payments add constraint payments_method_check
  check (method in ('przelew', 'gotowka', 'kaucja', 'blik', 'fv'));
alter table public.bank_accounts add constraint bank_accounts_bank
  check (bank in ('nest', 'pekao', 'pko', 'alior', 'millennium', 'erste', 'inny'));

alter table public.payments add column if not exists for_month date;
alter table public.payments drop constraint if exists payments_for_month_pierwszy;
alter table public.payments add constraint payments_for_month_pierwszy check (extract(day from for_month) = 1);
comment on column public.payments.for_month is
  'Za miesiąc: pierwszy dzień miesiąca, którego dotyczy wpłata; null = automatycznie od najstarszej należności';

alter table public.bank_accounts add column if not exists invoices boolean default false;
comment on column public.bank_accounts.invoices is
  'true = konto firmowe: wpłaty z wyciągu zapisują się jako FV (poza ryczałtem i limitem VAT)';

-- Odświeżenie listy kolumn w API Supabase.
notify pgrst, 'reload schema';

select 'gotowe' as migracja_020;
