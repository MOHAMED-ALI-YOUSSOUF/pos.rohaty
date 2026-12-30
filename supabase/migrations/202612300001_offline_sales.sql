-- Ventes faites sans Internet, envoyées à son retour.
-- À appliquer AVANT de déployer la version de l'application qui vend hors connexion.
-- Indépendante de l'étape 2 (202612290003), qui peut être appliquée avant ou après.

-- 1. Ce que l'on garde d'une vente hors connexion ----------------------------------
-- Numéro provisoire imprimé sur le ticket (C1-007) et heure d'arrivée sur le serveur.
-- created_at reste l'heure de la vente : elle compte dans la bonne journée.
alter table public.orders add column offline_number text;
alter table public.orders add column synced_at timestamptz;

-- Journal des envois : une ligne par opération reçue d'une caisse.
create table public.sync_operations (
  id uuid primary key, -- créé par la caisse, gardé à chaque envoi
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  order_id uuid not null references public.orders (id) on delete cascade,
  terminal_id uuid references public.terminals (id) on delete set null,
  seller_id uuid references public.profiles (id) on delete set null,
  synced_by uuid references public.profiles (id) on delete set null,
  offline_number text,
  received_amount numeric, -- espèces reçues, null si la commande n'était pas payée
  sold_at timestamptz not null,
  synced_at timestamptz not null default now(),
  -- Ce que le gérant doit vérifier : [{ code, detail }]
  issues jsonb not null default '[]',
  needs_review boolean not null default false,
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz
);
create index sync_operations_order_id_idx on public.sync_operations (order_id);
create index sync_operations_restaurant_id_idx on public.sync_operations (restaurant_id, synced_at);

alter table public.sync_operations enable row level security;
revoke all on public.sync_operations from anon, authenticated;
grant select on public.sync_operations to authenticated;
create policy "Staff can view sync operations of their restaurant" on public.sync_operations
  for select to authenticated using (restaurant_id = (select public.get_my_restaurant_id()));

-- 2. Réception d'une vente ------------------------------------------------------------
-- La vente a déjà eu lieu : le client est servi, l'argent est dans le tiroir. Elle n'est donc
-- pas refusée pour un prix ou un produit modifié entre-temps, mais enregistrée et signalée.
-- Une commande déjà payée ou annulée ailleurs n'est jamais modifiée : l'encaissement est
-- gardé dans le journal, à vérifier par le gérant.
-- Seules les espèces sont acceptées : aucun paiement électronique n'est confirmé sans serveur.
create function public.sync_sale(
  p_operation_id uuid,
  p_restaurant_id uuid, -- restaurant où la vente a été faite
  p_seller_id uuid,
  p_order_id uuid,
  p_age_seconds numeric, -- temps écoulé depuis la vente : juste même si la caisse n'est pas à l'heure
  p_order jsonb default null, -- { order_type, table_id, note, items: [{ product_id, name, quantity, unit_price, note }] } ; null : encaisse une commande existante
  p_received numeric default null, -- espèces reçues ; null : commande à payer
  p_offline_number text default null,
  p_terminal_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles;
  v_order public.orders;
  v_known public.sync_operations;
  v_seller_id uuid;
  v_terminal_id uuid;
  v_table_id uuid;
  v_sold_at timestamptz := now();
  v_items jsonb := p_order -> 'items';
  v_total numeric;
  v_valid boolean;
  v_unavailable text;
  v_repriced text;
  v_issues jsonb := '[]';
begin
  if p_received is null then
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
  if p_operation_id is null or p_order_id is null or (p_order is null and p_received is null) then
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

  -- Déjà reçue : même réponse, rien de plus. Un autre contenu ou un autre montant sous le
  -- même identifiant n'est jamais confirmé.
  select * into v_known from public.sync_operations where id = p_operation_id and order_id = p_order_id;
  if v_order.subtotal <> v_total or (v_known.id is not null and v_known.received_amount is distinct from p_received) then
    raise exception 'OPERATION_MISMATCH' using detail = v_order.order_number::text;
  end if;
  if v_known.id is not null then
    return public.order_receipt(v_order) || jsonb_build_object('issues', v_known.issues);
  end if;

  -- Le vendeur d'origine, ou celui qui envoie si son compte a été supprimé.
  select coalesce((select id from public.profiles where id = p_seller_id), v_me.id) into v_seller_id;
  -- Un terminal inconnu ne doit jamais empêcher une vente.
  select id into v_terminal_id from public.terminals
  where id = p_terminal_id and restaurant_id = v_me.restaurant_id;

  if p_age_seconds between -60 and 31 * 86400 then
    v_sold_at := now() - make_interval(secs => greatest(p_age_seconds, 0)::double precision);
  else
    v_issues := v_issues || jsonb_build_object('code', 'WRONG_CLOCK', 'detail', null);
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
      id, restaurant_id, table_id, order_type, status, subtotal, total, note, created_by, terminal_id,
      created_at, offline_number, synced_at
    ) values (
      p_order_id, v_me.restaurant_id, v_table_id, (p_order ->> 'order_type')::public.order_type, 'SENT_TO_KITCHEN',
      v_total, v_total, nullif(trim(p_order ->> 'note'), ''), v_seller_id, v_terminal_id,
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

  if p_received is not null then
    if p_received < v_order.total then
      raise exception 'INSUFFICIENT_AMOUNT';
    end if;
    if v_order.status in ('OPEN', 'SENT_TO_KITCHEN') then
      insert into public.payments (
        id, restaurant_id, order_id, amount, method, received_amount, change_amount, created_by, terminal_id, created_at
      ) values (
        p_operation_id, v_order.restaurant_id, v_order.id, v_order.total, 'CASH',
        p_received, p_received - v_order.total, v_seller_id, v_terminal_id, v_sold_at
      );
      update public.orders set status = 'PAID' where id = v_order.id returning * into v_order;
    elsif not exists (
      -- Ce même encaissement, enregistré juste avant la coupure sans que la caisse le sache :
      -- même identifiant, ou payé dans la même transaction que la commande (create_order).
      select 1 from public.payments
      where order_id = v_order.id and method = 'CASH'
        and (id = p_operation_id or (p_order is not null and created_at = v_order.created_at))
    ) then
      v_issues := v_issues || jsonb_build_object(
        'code', case when v_order.status = 'CANCELLED' then 'ORDER_CANCELLED' else 'ORDER_ALREADY_PAID' end, 'detail', null
      );
    end if;
  end if;

  insert into public.sync_operations (
    id, restaurant_id, order_id, terminal_id, seller_id, synced_by, offline_number, received_amount, sold_at, issues, needs_review
  ) values (
    p_operation_id, v_me.restaurant_id, v_order.id, v_terminal_id, v_seller_id, v_me.id, p_offline_number, p_received,
    v_sold_at, v_issues, v_issues <> '[]'
  );
  return public.order_receipt(v_order) || jsonb_build_object('issues', v_issues);
end;
$$;

-- 3. Le gérant a vérifié une vente signalée ---------------------------------------------
create function public.review_sync_operation(p_operation_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := public.require_profile('OWNER');
begin
  update public.sync_operations set needs_review = false, reviewed_by = v_me.id, reviewed_at = now()
  where id = p_operation_id and restaurant_id = v_me.restaurant_id and needs_review;
  return found;
end;
$$;

revoke execute on function
  public.sync_sale(uuid, uuid, uuid, uuid, numeric, jsonb, numeric, text, uuid),
  public.review_sync_operation(uuid)
from public, anon, authenticated;
grant execute on function
  public.sync_sale(uuid, uuid, uuid, uuid, numeric, jsonb, numeric, text, uuid),
  public.review_sync_operation(uuid)
to authenticated;
