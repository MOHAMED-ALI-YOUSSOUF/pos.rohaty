-- 1. Modes de paiement proposes par l'application (PAYMENT_METHODS) mais
--    absents de la base : l'encaissement echouait apres creation de la commande.
alter type public.payment_method add value if not exists 'CAC_PAY';
alter type public.payment_method add value if not exists 'SABA_PAY';
alter type public.payment_method add value if not exists 'DAHABPLUS';
alter type public.payment_method add value if not exists 'EXIM_PAY';

-- 2. Un compte pouvait se declarer OWNER de n'importe quel restaurant existant.
--    L'inscription ne peut desormais rattacher un profil qu'a un restaurant
--    qui n'en a encore aucun.
create or replace function public.restaurant_has_no_profile(target uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.profiles where restaurant_id = target);
$$;
revoke execute on function public.restaurant_has_no_profile(uuid) from public, anon;
grant execute on function public.restaurant_has_no_profile(uuid) to authenticated;

drop policy if exists "Users can create their own profile" on public.profiles;
create policy "Users can create their own profile" on public.profiles
  for insert to authenticated
  with check (user_id = auth.uid() and public.restaurant_has_no_profile(restaurant_id));
