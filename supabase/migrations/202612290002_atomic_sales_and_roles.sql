-- ÉTAPE 1 sur 2 : à appliquer AVANT de déployer la nouvelle version de l'application.
-- Compatible avec la version en ligne, qui écrit encore directement dans les tables.
-- L'étape 2 (202612290003) ferme ces écritures une fois la nouvelle version déployée.

-- 1. Comptes et rôles ---------------------------------------------------------
-- Un compte désactivé (is_active = false) n'accède plus à rien.
create or replace function public.get_my_restaurant_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select restaurant_id from public.profiles where user_id = auth.uid() and is_active;
$$;

-- Restaurant de l'utilisateur s'il a l'un des rôles demandés, sinon NULL.
create function public.my_restaurant_id_as(variadic roles public.user_role[]) returns uuid
language sql stable security definer set search_path = '' as $$
  select restaurant_id from public.profiles
  where user_id = auth.uid() and is_active and role = any (roles);
$$;

revoke execute on function public.get_my_restaurant_id() from public, anon;
revoke execute on function public.my_restaurant_id_as(public.user_role[]) from public, anon;
grant execute on function public.get_my_restaurant_id() to authenticated;
grant execute on function public.my_restaurant_id_as(public.user_role[]) to authenticated;

-- Catalogue, tables et réglages : tout le personnel lit, seul le gérant modifie.
drop policy "Staff can manage categories of their restaurant" on public.categories;
create policy "Staff can view categories of their restaurant" on public.categories
  for select to authenticated using (restaurant_id = (select public.get_my_restaurant_id()));
create policy "Owner can manage categories of their restaurant" on public.categories
  for all to authenticated
  using (restaurant_id = (select public.my_restaurant_id_as('OWNER')))
  with check (restaurant_id = (select public.my_restaurant_id_as('OWNER')));

drop policy "Staff can manage products of their restaurant" on public.products;
create policy "Staff can view products of their restaurant" on public.products
  for select to authenticated using (restaurant_id = (select public.get_my_restaurant_id()));
create policy "Owner can manage products of their restaurant" on public.products
  for all to authenticated
  using (restaurant_id = (select public.my_restaurant_id_as('OWNER')))
  with check (restaurant_id = (select public.my_restaurant_id_as('OWNER')));

drop policy "Staff can manage tables of their restaurant" on public.restaurant_tables;
create policy "Staff can view tables of their restaurant" on public.restaurant_tables
  for select to authenticated using (restaurant_id = (select public.get_my_restaurant_id()));
create policy "Owner can manage tables of their restaurant" on public.restaurant_tables
  for all to authenticated
  using (restaurant_id = (select public.my_restaurant_id_as('OWNER')))
  with check (restaurant_id = (select public.my_restaurant_id_as('OWNER')));

drop policy "Owners can update their restaurant" on public.restaurants;
create policy "Owners can update their restaurant" on public.restaurants
  for update to authenticated
  using (id = (select public.my_restaurant_id_as('OWNER')))
  with check (id = (select public.my_restaurant_id_as('OWNER')));

-- Sorties de caisse : saisies en son propre nom, par le gérant ou un caissier ;
-- supprimées par le gérant seul.
drop policy "cash_movements_insert_own" on public.cash_movements;
create policy "cash_movements_insert_own" on public.cash_movements
  for insert to authenticated with check (
    restaurant_id = (select public.my_restaurant_id_as('OWNER', 'CASHIER'))
    and created_by = (select id from public.profiles where user_id = (select auth.uid()))
  );
drop policy "cash_movements_delete_own" on public.cash_movements;
create policy "cash_movements_delete_own" on public.cash_movements
  for delete to authenticated using (restaurant_id = (select public.my_restaurant_id_as('OWNER')));

-- Ces règles s'appliquaient aussi aux visiteurs non connectés, sans utilité.
alter policy "Staff can manage orders of their restaurant" on public.orders to authenticated;
alter policy "Staff can manage order items of their restaurant" on public.order_items to authenticated;
alter policy "Staff can manage payments of their restaurant" on public.payments to authenticated;

alter function public.handle_updated_at() set search_path = '';

-- 2. Images : chaque gérant ne touche qu'au dossier de son restaurant ---------
drop policy if exists "Authenticated Upload" on storage.objects;
drop policy if exists "Authenticated Update" on storage.objects;
drop policy if exists "Authenticated Delete" on storage.objects;
drop policy if exists "Auth delete restaurant assets" on storage.objects;
create policy "Owner can manage images of their restaurant" on storage.objects
  for all to authenticated
  using (bucket_id = 'restaurant_assets'
    and (storage.foldername(name))[1] = (select public.my_restaurant_id_as('OWNER'))::text)
  with check (bucket_id = 'restaurant_assets'
    and (storage.foldername(name))[1] = (select public.my_restaurant_id_as('OWNER'))::text);

-- 3. Inscription ----------------------------------------------------------------
-- Restaurant et profil du gérant créés ensemble, ou pas du tout.
create function public.create_restaurant(p_name text, p_slug text, p_full_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid;
begin
  if auth.uid() is null then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  if exists (select 1 from public.profiles where user_id = auth.uid()) then
    raise exception 'ALREADY_REGISTERED';
  end if;

  insert into public.restaurants (name, slug) values (trim(p_name), p_slug)
  returning id into v_restaurant_id;
  insert into public.profiles (user_id, restaurant_id, full_name, role)
  values (auth.uid(), v_restaurant_id, trim(p_full_name), 'OWNER');
  return v_restaurant_id;
end;
$$;
revoke execute on function public.create_restaurant(text, text, text) from public, anon;
grant execute on function public.create_restaurant(text, text, text) to authenticated;

-- D'ici l'étape 2, la version en ligne crée encore le profil juste après le restaurant :
-- un restaurant plus ancien et sans gérant ne peut plus être pris par un nouveau compte.
create or replace function public.restaurant_has_no_profile(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.profiles where restaurant_id = target)
    and exists (select 1 from public.restaurants where id = target and created_at > now() - interval '10 minutes');
$$;

-- 4. Terminaux ------------------------------------------------------------------
-- Une ligne par caisse. L'identifiant est créé et gardé par l'appareil ; le numéro
-- (C1, C2…) est donné par le serveur. Sert à savoir quelle caisse a vendu, pas à l'autoriser.
create table public.terminals (
  id uuid primary key,
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  number integer not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (restaurant_id, number)
);
alter table public.terminals enable row level security;
revoke all on public.terminals from anon, authenticated;
grant select on public.terminals to authenticated;
create policy "Staff can view terminals of their restaurant" on public.terminals
  for select to authenticated using (restaurant_id = (select public.get_my_restaurant_id()));

alter table public.orders add column terminal_id uuid references public.terminals (id) on delete set null;
alter table public.payments add column terminal_id uuid references public.terminals (id) on delete set null;

-- 5. Ventes ---------------------------------------------------------------------
-- Dernier rempart, valable aussi pour la version en ligne : jamais deux paiements par commande.
create unique index payments_one_paid_per_order on public.payments (order_id) where status = 'PAID';

-- Fonctions internes, appelées seulement par celles qui suivent.
create function public.require_profile(variadic roles public.user_role[]) returns public.profiles
language plpgsql stable set search_path = '' as $$
declare
  v_profile public.profiles;
begin
  select * into v_profile from public.profiles
  where user_id = auth.uid() and is_active and role = any (roles);
  if not found then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  return v_profile;
end;
$$;

create function public.order_receipt(p_order public.orders) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'id', p_order.id, 'order_number', p_order.order_number, 'status', p_order.status,
    'total', p_order.total, 'created_at', p_order.created_at
  );
$$;

create function public.record_payment(
  p_payment_id uuid, p_order public.orders, p_method public.payment_method, p_received numeric,
  p_profile_id uuid, p_terminal_id uuid
) returns public.orders
language plpgsql set search_path = '' as $$
declare
  v_is_cash boolean := p_method = 'CASH';
  v_order public.orders;
begin
  if not exists (
    select 1 from public.restaurants
    where id = p_order.restaurant_id and p_method::text = any (enabled_payment_methods)
  ) then
    raise exception 'PAYMENT_METHOD_DISABLED';
  end if;
  if v_is_cash and (p_received is null or p_received < p_order.total) then
    raise exception 'INSUFFICIENT_AMOUNT';
  end if;

  insert into public.payments (
    id, restaurant_id, order_id, amount, method, received_amount, change_amount, created_by, terminal_id
  ) values (
    p_payment_id, p_order.restaurant_id, p_order.id, p_order.total, p_method,
    case when v_is_cash then p_received else p_order.total end,
    case when v_is_cash then p_received - p_order.total else 0 end,
    p_profile_id, p_terminal_id
  );
  update public.orders set status = 'PAID' where id = p_order.id returning * into v_order;
  return v_order;
end;
$$;

-- Enregistre une commande et ses articles, et son paiement si p_method est donné
-- (sinon la commande part en cuisine). Tout est enregistré, ou rien.
-- p_order_id est créé par la caisse : renvoyer la même vente rend la commande existante.
-- Restaurant et vendeur viennent du compte connecté, noms et prix du catalogue.
create function public.create_order(
  p_order_id uuid,
  p_order_type public.order_type,
  p_items jsonb, -- [{ product_id, quantity, unit_price, note }]
  p_table_id uuid default null,
  p_note text default null,
  p_method public.payment_method default null,
  p_received numeric default null,
  p_terminal_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles;
  v_order public.orders;
  v_terminal_id uuid;
  v_total numeric;
  v_valid boolean;
  v_unavailable text;
  v_repriced text;
begin
  if p_method is null then
    v_me := public.require_profile('OWNER', 'CASHIER', 'WAITER');
  else
    v_me := public.require_profile('OWNER', 'CASHIER');
  end if;

  if p_order_id is null or p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'INVALID_ORDER';
  end if;
  select sum(i.quantity * i.unit_price), coalesce(bool_and(coalesce(i.quantity > 0 and i.unit_price >= 0, false)), false)
  into v_total, v_valid
  from jsonb_to_recordset(p_items) as i (quantity integer, unit_price numeric);
  if not v_valid then
    raise exception 'INVALID_ORDER';
  end if;

  -- Deux envois simultanés de la même vente passent l'un après l'autre.
  perform pg_advisory_xact_lock(hashtextextended(p_order_id::text, 0));

  select * into v_order from public.orders where id = p_order_id;
  if found then
    if v_order.restaurant_id <> v_me.restaurant_id then
      raise exception 'NOT_ALLOWED' using errcode = '42501';
    end if;
    -- Même identifiant mais autre contenu : ne jamais confirmer une vente qui n'est pas celle-là.
    if v_order.subtotal <> v_total or (p_method is not null and v_order.status <> 'PAID') then
      raise exception 'OPERATION_MISMATCH' using detail = v_order.order_number::text;
    end if;
    -- Annulée ailleurs entre les deux envois : le dire, au lieu de confirmer un envoi en cuisine.
    if v_order.status = 'CANCELLED' then
      raise exception 'ORDER_CANCELLED';
    end if;
    return public.order_receipt(v_order);
  end if;

  -- Un produit supprimé au même moment attend la fin de la vente : elle garde toutes ses lignes.
  perform 1 from public.products
  where restaurant_id = v_me.restaurant_id
    and id in (select i.product_id from jsonb_to_recordset(p_items) as i (product_id uuid))
  order by id for key share;

  select
    string_agg(coalesce(p.name, 'produit supprimé'), ', ') filter (where p.is_available is not true),
    string_agg(p.name, ', ') filter (where p.price <> i.unit_price)
  into v_unavailable, v_repriced
  from jsonb_to_recordset(p_items) as i (product_id uuid, unit_price numeric)
  left join public.products p on p.id = i.product_id and p.restaurant_id = v_me.restaurant_id;
  if v_unavailable is not null then
    raise exception 'PRODUCT_UNAVAILABLE' using detail = v_unavailable;
  end if;
  if v_repriced is not null then
    raise exception 'PRICE_CHANGED' using detail = v_repriced;
  end if;

  if p_table_id is not null and not exists (
    select 1 from public.restaurant_tables where id = p_table_id and restaurant_id = v_me.restaurant_id
  ) then
    raise exception 'TABLE_NOT_FOUND';
  end if;

  -- Un terminal inconnu ne doit jamais empêcher une vente.
  select id into v_terminal_id from public.terminals
  where id = p_terminal_id and restaurant_id = v_me.restaurant_id;

  insert into public.orders (
    id, restaurant_id, table_id, order_type, status, subtotal, total, note, created_by, terminal_id
  ) values (
    p_order_id, v_me.restaurant_id, p_table_id, p_order_type,
    case when p_method is null then 'SENT_TO_KITCHEN' else 'OPEN' end::public.order_status,
    v_total, v_total, nullif(trim(p_note), ''), v_me.id, v_terminal_id
  ) returning * into v_order;

  insert into public.order_items (order_id, product_id, product_name, quantity, unit_price, total, note)
  select p_order_id, p.id, p.name, i.quantity, i.unit_price, i.quantity * i.unit_price, nullif(trim(i.note), '')
  from rows from (
    jsonb_to_recordset(p_items) as (product_id uuid, quantity integer, unit_price numeric, note text)
  ) with ordinality as i (product_id, quantity, unit_price, note, line)
  join public.products p on p.id = i.product_id
  order by i.line;

  if p_method is not null then
    v_order := public.record_payment(gen_random_uuid(), v_order, p_method, p_received, v_me.id, v_terminal_id);
  end if;
  return public.order_receipt(v_order);
end;
$$;

-- Encaisse une commande en attente. p_payment_id est créé par la caisse : renvoyer le même
-- paiement le confirme ; un autre paiement sur une commande déjà payée est refusé.
create function public.pay_order(
  p_payment_id uuid,
  p_order_id uuid,
  p_method public.payment_method,
  p_received numeric default null,
  p_terminal_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := public.require_profile('OWNER', 'CASHIER');
  v_order public.orders;
begin
  -- Le verrou fait attendre une seconde caisse, qui voit ensuite la commande payée ou annulée.
  select * into v_order from public.orders
  where id = p_order_id and restaurant_id = v_me.restaurant_id for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  if exists (
    select 1 from public.payments
    where id = p_payment_id and order_id = p_order_id and method = p_method
      and (method <> 'CASH' or received_amount = p_received)
  ) then
    return public.order_receipt(v_order);
  end if;
  if v_order.status = 'CANCELLED' then
    raise exception 'ORDER_CANCELLED';
  elsif v_order.status not in ('OPEN', 'SENT_TO_KITCHEN') then
    raise exception 'ORDER_ALREADY_PAID';
  end if;

  v_order := public.record_payment(p_payment_id, v_order, p_method, p_received, v_me.id, (
    select id from public.terminals where id = p_terminal_id and restaurant_id = v_me.restaurant_id
  ));
  return public.order_receipt(v_order);
end;
$$;

-- Annule une commande non payée. L'annuler deux fois ne pose pas de problème.
create function public.cancel_order(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := public.require_profile('OWNER', 'CASHIER');
  v_order public.orders;
begin
  select * into v_order from public.orders
  where id = p_order_id and restaurant_id = v_me.restaurant_id for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND';
  elsif v_order.status not in ('OPEN', 'SENT_TO_KITCHEN', 'CANCELLED') then
    raise exception 'ORDER_ALREADY_PAID';
  end if;

  update public.orders set status = 'CANCELLED' where id = p_order_id returning * into v_order;
  return public.order_receipt(v_order);
end;
$$;

-- Déclare une caisse et rend son numéro ; la redéclarer rend le même.
create function public.register_terminal(p_terminal_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := public.require_profile('OWNER', 'CASHIER', 'WAITER');
  v_number integer;
begin
  -- Deux caisses déclarées en même temps reçoivent des numéros différents.
  perform 1 from public.restaurants where id = v_me.restaurant_id for no key update;

  select number into v_number from public.terminals
  where id = p_terminal_id and restaurant_id = v_me.restaurant_id;
  if not found then
    insert into public.terminals (id, restaurant_id, number, created_by)
    select p_terminal_id, v_me.restaurant_id, coalesce(max(number), 0) + 1, v_me.id
    from public.terminals where restaurant_id = v_me.restaurant_id
    returning number into v_number;
  end if;
  return v_number;
end;
$$;

revoke execute on function
  public.require_profile(public.user_role[]),
  public.order_receipt(public.orders),
  public.record_payment(uuid, public.orders, public.payment_method, numeric, uuid, uuid),
  public.create_order(uuid, public.order_type, jsonb, uuid, text, public.payment_method, numeric, uuid),
  public.pay_order(uuid, uuid, public.payment_method, numeric, uuid),
  public.cancel_order(uuid),
  public.register_terminal(uuid)
from public, anon, authenticated;
grant execute on function
  public.create_order(uuid, public.order_type, jsonb, uuid, text, public.payment_method, numeric, uuid),
  public.pay_order(uuid, uuid, public.payment_method, numeric, uuid),
  public.cancel_order(uuid),
  public.register_terminal(uuid)
to authenticated;
