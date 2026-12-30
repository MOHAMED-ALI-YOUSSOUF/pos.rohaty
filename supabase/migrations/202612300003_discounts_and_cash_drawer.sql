-- Remises et tiroir-caisse.
-- À appliquer AVANT de déployer la version de l'application qui les propose.
-- La version précédente continue de fonctionner : elle vend sans remise.

-- 1. Réglages du restaurant, modifiables par le gérant seul ---------------------------
alter table public.restaurants
  -- Remise maximale d'un caissier, en % du sous-total. 0 : aucune. Le gérant n'a pas de plafond.
  add column cashier_discount_limit smallint not null default 0 check (cashier_discount_limit between 0 and 100),
  -- Un tiroir-caisse est branché sur l'imprimante des reçus.
  add column cash_drawer boolean not null default false;

-- 2. Commandes -------------------------------------------------------------------------
-- La colonne discount existait déjà, toujours à 0. Elle contient un montant : total = subtotal - discount.
alter table public.orders
  add column discount_by uuid references public.profiles (id) on delete set null, -- qui a accordé la remise
  add constraint orders_discount_valid check (discount between 0 and subtotal);
alter table public.sync_operations add column discount numeric(12,2); -- null : envoyée par une version sans remise

-- Fonctions internes, appelées seulement par celles qui suivent.
-- Remise maximale d'un compte, en % : un serveur, qui n'encaisse pas, n'en accorde aucune.
create function public.discount_limit(p_profile public.profiles) returns numeric
language sql stable set search_path = '' as $$
  select case p_profile.role
    when 'OWNER' then 100
    when 'CASHIER' then (select cashier_discount_limit from public.restaurants where id = p_profile.restaurant_id)
    else 0
  end;
$$;

create function public.change_discount(p_order public.orders, p_discount numeric, p_profile_id uuid) returns public.orders
language sql set search_path = '' as $$
  update public.orders
  set discount = p_discount, total = subtotal - p_discount, discount_by = case when p_discount > 0 then p_profile_id end
  where id = p_order.id
  returning *;
$$;

-- 3. Ventes ------------------------------------------------------------------------------
-- Mêmes fonctions qu'avant, avec la remise (p_discount). Les anciennes sont retirées : deux versions
-- côte à côte rendraient les appels ambigus.
drop function public.create_order(uuid, public.order_type, jsonb, uuid, text, public.payment_method, numeric, uuid);
drop function public.pay_order(uuid, uuid, public.payment_method, numeric, uuid);
drop function public.sync_sale(uuid, uuid, uuid, uuid, numeric, jsonb, numeric, text, uuid, public.payment_method);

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
  p_terminal_id uuid default null,
  p_discount numeric default 0 -- montant, pas un pourcentage
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles;
  v_order public.orders;
  v_terminal_id uuid;
  v_total numeric; -- avant remise
  v_discount numeric := round(coalesce(p_discount, 0), 2);
  v_limit numeric;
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
  if not v_valid or v_discount not between 0 and v_total then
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
    -- Envoyée en cuisine puis payée ailleurs, sa remise a pu changer à l'encaissement.
    if v_order.subtotal <> v_total or (p_method is not null and v_order.status <> 'PAID')
      or (v_order.discount <> v_discount and (p_method is not null or v_order.status <> 'PAID'))
    then
      raise exception 'OPERATION_MISMATCH' using detail = v_order.order_number::text;
    end if;
    -- Annulée ailleurs entre les deux envois : le dire, au lieu de confirmer un envoi en cuisine.
    if v_order.status = 'CANCELLED' then
      raise exception 'ORDER_CANCELLED';
    end if;
    return public.order_receipt(v_order);
  end if;

  v_limit := public.discount_limit(v_me);
  if v_discount > v_total * v_limit / 100 then
    raise exception 'DISCOUNT_TOO_HIGH' using detail = v_limit || ' %';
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
    id, restaurant_id, table_id, order_type, status, subtotal, discount, discount_by, total, note, created_by, terminal_id
  ) values (
    p_order_id, v_me.restaurant_id, p_table_id, p_order_type,
    case when p_method is null then 'SENT_TO_KITCHEN' else 'OPEN' end::public.order_status,
    v_total, v_discount, case when v_discount > 0 then v_me.id end, v_total - v_discount, nullif(trim(p_note), ''), v_me.id, v_terminal_id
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

-- Encaisse une commande en attente, et change sa remise si besoin. p_payment_id est créé par la
-- caisse : renvoyer le même paiement le confirme ; un autre paiement sur une commande déjà payée
-- est refusé.
create function public.pay_order(
  p_payment_id uuid,
  p_order_id uuid,
  p_method public.payment_method,
  p_received numeric default null,
  p_terminal_id uuid default null,
  p_discount numeric default null -- null : garde la remise de la commande
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := public.require_profile('OWNER', 'CASHIER');
  v_order public.orders;
  v_discount numeric;
  v_limit numeric;
begin
  -- Le verrou fait attendre une seconde caisse, qui voit ensuite la commande payée ou annulée.
  select * into v_order from public.orders
  where id = p_order_id and restaurant_id = v_me.restaurant_id for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND';
  end if;
  v_discount := coalesce(round(p_discount, 2), v_order.discount);
  if v_discount not between 0 and v_order.subtotal then
    raise exception 'INVALID_ORDER';
  end if;

  if exists (
    select 1 from public.payments
    where id = p_payment_id and order_id = p_order_id and method = p_method
      and amount = v_order.subtotal - v_discount
      and (method <> 'CASH' or received_amount = p_received)
  ) then
    return public.order_receipt(v_order);
  end if;
  if v_order.status = 'CANCELLED' then
    raise exception 'ORDER_CANCELLED';
  elsif v_order.status not in ('OPEN', 'SENT_TO_KITCHEN') then
    raise exception 'ORDER_ALREADY_PAID';
  end if;

  if v_discount <> v_order.discount then
    v_limit := public.discount_limit(v_me);
    if v_discount > v_order.subtotal * v_limit / 100 then
      raise exception 'DISCOUNT_TOO_HIGH' using detail = v_limit || ' %';
    end if;
    v_order := public.change_discount(v_order, v_discount, v_me.id);
  end if;

  v_order := public.record_payment(p_payment_id, v_order, p_method, p_received, v_me.id, (
    select id from public.terminals where id = p_terminal_id and restaurant_id = v_me.restaurant_id
  ));
  return public.order_receipt(v_order);
end;
$$;

-- Reçoit une vente faite hors connexion. Elle a déjà eu lieu : le client est servi, l'argent est
-- reçu. Elle n'est donc pas refusée pour un prix, un produit ou un plafond de remise modifié
-- entre-temps, mais enregistrée et signalée.
-- Une commande déjà payée ou annulée ailleurs n'est jamais modifiée : l'encaissement est
-- gardé dans le journal, à vérifier par le gérant.
create function public.sync_sale(
  p_operation_id uuid,
  p_restaurant_id uuid, -- restaurant où la vente a été faite
  p_seller_id uuid,
  p_order_id uuid,
  p_age_seconds numeric, -- temps écoulé depuis la vente : juste même si la caisse n'est pas à l'heure
  p_order jsonb default null, -- { order_type, table_id, note, items: [{ product_id, name, quantity, unit_price, note }] } ; null : encaisse une commande existante
  p_received numeric default null, -- montant reçu, utile aux espèces seulement
  p_offline_number text default null,
  p_terminal_id uuid default null,
  p_method public.payment_method default null, -- null : commande à payer
  p_discount numeric default null -- remise accordée ; null : version précédente de la caisse, sans remise
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles;
  -- La version précédente de la caisse n'envoie que des espèces, sans dire le mode.
  v_method public.payment_method := coalesce(p_method, case when p_received is not null then 'CASH'::public.payment_method end);
  v_received numeric;
  v_order public.orders;
  v_known public.sync_operations;
  v_seller public.profiles;
  v_terminal_id uuid;
  v_table_id uuid;
  v_sold_at timestamptz := now();
  v_items jsonb := p_order -> 'items';
  v_total numeric; -- avant remise
  v_discount numeric;
  v_due numeric; -- ce que la caisse a demandé au client
  v_valid boolean;
  v_unavailable text;
  v_repriced text;
  v_issues jsonb := '[]';
begin
  if v_method is null then
    v_me := public.require_profile('OWNER', 'CASHIER', 'WAITER');
  else
    v_me := public.require_profile('OWNER', 'CASHIER');
  end if;
  -- Le compte connecté peut avoir changé depuis la vente : elle ne va jamais dans un autre restaurant.
  if p_restaurant_id is distinct from v_me.restaurant_id
    or exists (select 1 from public.profiles where id = p_seller_id and restaurant_id <> v_me.restaurant_id)
  then
    raise exception 'OTHER_RESTAURANT';
  end if;
  if p_operation_id is null or p_order_id is null or (p_order is null and v_method is null) then
    raise exception 'INVALID_ORDER';
  end if;

  -- Même verrou que create_order : deux envois de la même vente passent l'un après l'autre.
  perform pg_advisory_xact_lock(hashtextextended(p_order_id::text, 0));
  select * into v_order from public.orders where id = p_order_id for update;
  if found and v_order.restaurant_id <> v_me.restaurant_id then
    raise exception 'OTHER_RESTAURANT';
  end if;

  if p_order is not null then
    if jsonb_typeof(v_items) is distinct from 'array' then
      raise exception 'INVALID_ORDER';
    end if;
    select sum(i.quantity * i.unit_price), coalesce(bool_and(coalesce(i.quantity > 0 and i.unit_price >= 0, false)), false)
    into v_total, v_valid
    from jsonb_to_recordset(v_items) as i (quantity integer, unit_price numeric);
    if not v_valid then
      raise exception 'INVALID_ORDER';
    end if;
  end if;
  v_discount := coalesce(round(p_discount, 2), v_order.discount, 0);
  v_due := coalesce(v_total, v_order.subtotal) - v_discount;
  if v_discount < 0 or v_due < 0 then
    raise exception 'INVALID_ORDER';
  end if;

  -- Déjà reçue : même réponse, rien de plus. Un autre contenu, une autre remise, un autre mode de
  -- paiement ou un autre montant sous le même identifiant n'est jamais confirmé. Envoyée en cuisine
  -- puis payée ailleurs, sa remise a pu changer à l'encaissement.
  select * into v_known from public.sync_operations where id = p_operation_id and order_id = p_order_id;
  if v_order.subtotal <> v_total
    or (p_order is not null and v_order.discount <> v_discount and (v_method is not null or v_order.status <> 'PAID'))
    or (v_known.id is not null and (v_known.method is distinct from v_method or v_known.discount is distinct from round(p_discount, 2)
      or (v_method = 'CASH' and v_known.received_amount is distinct from p_received)))
  then
    raise exception 'OPERATION_MISMATCH' using detail = v_order.order_number::text;
  end if;
  if v_known.id is not null then
    return public.order_receipt(v_order) || jsonb_build_object('issues', v_known.issues);
  end if;

  -- Le vendeur d'origine, ou celui qui envoie si son compte a été supprimé.
  select * into v_seller from public.profiles where id = p_seller_id;
  if not found then
    v_seller := v_me;
  end if;
  -- Un terminal inconnu ne doit jamais empêcher une vente.
  select id into v_terminal_id from public.terminals
  where id = p_terminal_id and restaurant_id = v_me.restaurant_id;

  if p_age_seconds between -60 and 31 * 86400 then
    v_sold_at := now() - make_interval(secs => greatest(p_age_seconds, 0)::double precision);
  else
    v_issues := v_issues || jsonb_build_object('code', 'WRONG_CLOCK', 'detail', null);
  end if;

  -- La remise a été accordée hors connexion : trop forte, elle est gardée et signalée. Le nom du vendeur
  -- vient de la caisse : seul le gérant qui envoie sa propre vente échappe au plafond.
  if v_discount <> coalesce(v_order.discount, 0) and v_order.status is distinct from 'PAID' and v_order.status is distinct from 'CANCELLED'
    and v_discount > coalesce(v_total, v_order.subtotal) * least(public.discount_limit(v_me), public.discount_limit(v_seller)) / 100
  then
    v_issues := v_issues || jsonb_build_object('code', 'DISCOUNT_TOO_HIGH', 'detail', format('%s sur %s', trim_scale(v_discount), trim_scale(coalesce(v_total, v_order.subtotal))));
  end if;

  if p_order is not null and v_order.id is not null then
    -- Envoyée une première fois avant la coupure, et bien enregistrée. Son ticket porte un numéro provisoire : le garder permet de la retrouver.
    update public.orders set offline_number = coalesce(offline_number, p_offline_number), synced_at = coalesce(synced_at, now())
    where id = p_order_id returning * into v_order;
  elsif p_order is not null then
    -- Un produit supprimé au même moment attend la fin de la vente.
    perform 1 from public.products
    where id in (select i.product_id from jsonb_to_recordset(v_items) as i (product_id uuid))
    order by id for key share;
    if exists (
      select 1 from jsonb_to_recordset(v_items) as i (product_id uuid)
      join public.products p on p.id = i.product_id
      where p.restaurant_id <> v_me.restaurant_id
    ) then
      raise exception 'OTHER_RESTAURANT';
    end if;

    select
      string_agg(coalesce(p.name, i.name, 'produit supprimé'), ', ') filter (where p.is_available is not true),
      string_agg(format('%s (%s au lieu de %s)', p.name, trim_scale(i.unit_price), trim_scale(p.price)), ', ') filter (where p.price <> i.unit_price)
    into v_unavailable, v_repriced
    from jsonb_to_recordset(v_items) as i (product_id uuid, name text, unit_price numeric)
    left join public.products p on p.id = i.product_id;
    if v_unavailable is not null then
      v_issues := v_issues || jsonb_build_object('code', 'PRODUCT_UNAVAILABLE', 'detail', v_unavailable);
    end if;
    if v_repriced is not null then
      v_issues := v_issues || jsonb_build_object('code', 'PRICE_CHANGED', 'detail', v_repriced);
    end if;

    if p_order ->> 'table_id' is not null then
      select id into v_table_id from public.restaurant_tables
      where id = (p_order ->> 'table_id')::uuid and restaurant_id = v_me.restaurant_id;
      if not found then
        v_issues := v_issues || jsonb_build_object('code', 'TABLE_NOT_FOUND', 'detail', null);
      end if;
    end if;

    insert into public.orders (
      id, restaurant_id, table_id, order_type, status, subtotal, discount, discount_by, total, note, created_by, terminal_id,
      created_at, offline_number, synced_at
    ) values (
      p_order_id, v_me.restaurant_id, v_table_id, (p_order ->> 'order_type')::public.order_type, 'SENT_TO_KITCHEN',
      v_total, v_discount, case when v_discount > 0 then v_seller.id end, v_due, nullif(trim(p_order ->> 'note'), ''), v_seller.id, v_terminal_id,
      v_sold_at, p_offline_number, now()
    ) returning * into v_order;

    insert into public.order_items (order_id, product_id, product_name, quantity, unit_price, total, note)
    select p_order_id, p.id, coalesce(p.name, i.name, 'Produit supprimé'), i.quantity, i.unit_price, i.quantity * i.unit_price, nullif(trim(i.note), '')
    from rows from (
      jsonb_to_recordset(v_items) as (product_id uuid, name text, quantity integer, unit_price numeric, note text)
    ) with ordinality as i (product_id, name, quantity, unit_price, note, line)
    left join public.products p on p.id = i.product_id
    order by i.line;
  elsif v_order.id is null then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  if v_method is not null then
    v_received := case when v_method = 'CASH' then p_received else v_due end;
    if v_received is null or v_received < v_due then
      raise exception 'INSUFFICIENT_AMOUNT';
    end if;
    if v_order.status in ('OPEN', 'SENT_TO_KITCHEN') then
      if v_discount <> v_order.discount then
        v_order := public.change_discount(v_order, v_discount, v_seller.id);
      end if;
      insert into public.payments (
        id, restaurant_id, order_id, amount, method, received_amount, change_amount, created_by, terminal_id, created_at
      ) values (
        p_operation_id, v_order.restaurant_id, v_order.id, v_order.total, v_method,
        v_received, v_received - v_order.total, v_seller.id, v_terminal_id, v_sold_at
      );
      update public.orders set status = 'PAID' where id = v_order.id returning * into v_order;
    elsif not exists (
      -- Ce même encaissement, enregistré juste avant la coupure sans que la caisse le sache :
      -- même identifiant, ou payé dans la même transaction que la commande (create_order).
      select 1 from public.payments
      where order_id = v_order.id and method = v_method and amount = v_due
        and (id = p_operation_id or (p_order is not null and created_at = v_order.created_at))
    ) then
      v_issues := v_issues || jsonb_build_object(
        'code', case when v_order.status = 'CANCELLED' then 'ORDER_CANCELLED' else 'ORDER_ALREADY_PAID' end, 'detail', null
      );
    end if;
  end if;

  insert into public.sync_operations (
    id, restaurant_id, order_id, terminal_id, seller_id, synced_by, offline_number, method, received_amount, discount, sold_at, issues, needs_review
  ) values (
    p_operation_id, v_me.restaurant_id, v_order.id, v_terminal_id, v_seller.id, v_me.id, p_offline_number, v_method, v_received, round(p_discount, 2),
    v_sold_at, v_issues, v_issues <> '[]'
  );
  return public.order_receipt(v_order) || jsonb_build_object('issues', v_issues);
end;
$$;

revoke execute on function
  public.discount_limit(public.profiles),
  public.change_discount(public.orders, numeric, uuid),
  public.create_order(uuid, public.order_type, jsonb, uuid, text, public.payment_method, numeric, uuid, numeric),
  public.pay_order(uuid, uuid, public.payment_method, numeric, uuid, numeric),
  public.sync_sale(uuid, uuid, uuid, uuid, numeric, jsonb, numeric, text, uuid, public.payment_method, numeric)
from public, anon, authenticated;
grant execute on function
  public.create_order(uuid, public.order_type, jsonb, uuid, text, public.payment_method, numeric, uuid, numeric),
  public.pay_order(uuid, uuid, public.payment_method, numeric, uuid, numeric),
  public.sync_sale(uuid, uuid, uuid, uuid, numeric, jsonb, numeric, text, uuid, public.payment_method, numeric)
to authenticated;
