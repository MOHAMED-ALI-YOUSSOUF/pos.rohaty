-- Copie de la structure de production (tables, contraintes, RLS) relevée en
-- lecture seule le 2026-12-29. Sert UNIQUEMENT aux tests locaux (PGlite) : ce
-- fichier n'est pas une migration et ne doit pas être exécuté sur Supabase.

-- Équivalents minimaux de ce que Supabase fournit --------------------------
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create function auth.role() returns text language sql stable as $$ select current_user::text $$;
create schema storage;
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text not null,
  name text not null,
  unique (bucket_id, name)
);
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:cardinality(string_to_array(name, '/')) - 1]
$$;
alter table storage.objects enable row level security;
grant usage on schema auth, public, storage to anon, authenticated;
grant select, insert, update, delete on storage.objects to anon, authenticated;

-- Types ---------------------------------------------------------------------
create type public.cash_movement_type as enum ('CASH_OUT', 'CASH_IN');
create type public.order_status as enum ('OPEN', 'SENT_TO_KITCHEN', 'PAID', 'CANCELLED', 'COMPLETED');
create type public.order_type as enum ('DINE_IN', 'TAKEAWAY');
create type public.payment_method as enum ('CASH', 'DMONEY', 'WAAFI', 'CARD', 'OTHER');
create type public.payment_status as enum ('UNPAID', 'PAID', 'REFUNDED');
create type public.user_role as enum ('OWNER', 'CASHIER', 'WAITER');

-- Tables --------------------------------------------------------------------
create table public.restaurants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  logo_url text,
  cover_url text,
  description text,
  phone text,
  address text,
  currency text not null default 'FDJ',
  primary_color text default '#000000',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  kitchen_printer_name text,
  receipt_printer_name text,
  enabled_payment_methods text[] not null
    default array['CASH', 'DMONEY', 'WAAFI', 'CARD', 'CAC_PAY', 'SABA_PAY', 'DAHABPLUS', 'EXIM_PAY', 'OTHER']
    check (cardinality(enabled_payment_methods) > 0)
);

create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  full_name text not null,
  role public.user_role not null default 'OWNER',
  created_at timestamptz not null default now(),
  is_active boolean not null default true,
  unique (user_id, restaurant_id)
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  name text not null,
  description text,
  image_url text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  category_id uuid not null references public.categories (id) on delete cascade,
  name text not null,
  description text,
  image_url text,
  price numeric(12,2) not null check (price >= 0),
  is_available boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.restaurant_tables (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create sequence public.orders_order_number_seq;
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  table_id uuid references public.restaurant_tables (id) on delete set null,
  order_number integer not null default nextval('public.orders_order_number_seq'),
  order_type public.order_type not null default 'DINE_IN',
  status public.order_status not null default 'OPEN',
  subtotal numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  note text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  product_name text not null,
  quantity integer not null check (quantity > 0),
  unit_price numeric(12,2) not null,
  total numeric(12,2) not null,
  note text
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  order_id uuid not null references public.orders (id) on delete cascade,
  amount numeric(12,2) not null,
  method public.payment_method not null,
  status public.payment_status not null default 'PAID',
  received_amount numeric(12,2),
  change_amount numeric(12,2),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.cash_movements (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  type public.cash_movement_type not null default 'CASH_OUT',
  amount numeric(12,2) not null check (amount > 0),
  reason text not null,
  note text,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

-- Fonction d'isolation ------------------------------------------------------
create function public.get_my_restaurant_id() returns uuid
language sql stable security definer set search_path to 'public' as $$
  select restaurant_id from public.profiles where user_id = auth.uid() limit 1;
$$;

create function public.handle_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
create trigger restaurants_updated_at before update on public.restaurants
  for each row execute function public.handle_updated_at();
create trigger categories_updated_at before update on public.categories
  for each row execute function public.handle_updated_at();
create trigger products_updated_at before update on public.products
  for each row execute function public.handle_updated_at();
create trigger orders_updated_at before update on public.orders
  for each row execute function public.handle_updated_at();

-- Droits et RLS -------------------------------------------------------------
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;

alter table public.restaurants enable row level security;
alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.restaurant_tables enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payments enable row level security;
alter table public.cash_movements enable row level security;

create policy "Public can view restaurants" on public.restaurants
  for select to anon, authenticated using (true);
create policy "Authenticated users can create restaurant" on public.restaurants
  for insert to authenticated with check (true);
create policy "Owners can update their restaurant" on public.restaurants
  for update to authenticated using (id = public.get_my_restaurant_id());

create policy "Users can create their own profile" on public.profiles
  for insert to authenticated with check (user_id = auth.uid());
create policy "Users can view their own profile" on public.profiles
  for select to authenticated using (user_id = auth.uid());
create policy "Users can view profiles of their restaurant" on public.profiles
  for select to authenticated using (restaurant_id = public.get_my_restaurant_id());

create policy "Public can view active categories" on public.categories
  for select using (is_active = true);
create policy "Staff can manage categories of their restaurant" on public.categories
  for all using (restaurant_id = public.get_my_restaurant_id());

create policy "Public can view available products" on public.products
  for select using (is_available = true);
create policy "Staff can manage products of their restaurant" on public.products
  for all using (restaurant_id = public.get_my_restaurant_id());

create policy "Staff can manage tables of their restaurant" on public.restaurant_tables
  for all using (restaurant_id = public.get_my_restaurant_id());

create policy "Staff can manage orders of their restaurant" on public.orders
  for all using (restaurant_id = public.get_my_restaurant_id());

create policy "Staff can manage order items of their restaurant" on public.order_items
  for all using (exists (
    select 1 from public.orders o
    where o.id = order_items.order_id and o.restaurant_id = public.get_my_restaurant_id()
  ));

create policy "Staff can manage payments of their restaurant" on public.payments
  for all using (restaurant_id = public.get_my_restaurant_id());

create policy "cash_movements_select_own" on public.cash_movements
  for select to authenticated using (restaurant_id = public.get_my_restaurant_id());
create policy "cash_movements_insert_own" on public.cash_movements
  for insert to authenticated with check (restaurant_id = public.get_my_restaurant_id());
create policy "cash_movements_delete_own" on public.cash_movements
  for delete to authenticated using (restaurant_id = public.get_my_restaurant_id());

create policy "Public Access" on storage.objects
  for select using (bucket_id = 'restaurant_assets');
create policy "Authenticated Upload" on storage.objects
  for insert with check (bucket_id = 'restaurant_assets' and auth.role() = 'authenticated');
create policy "Authenticated Update" on storage.objects
  for update using (bucket_id = 'restaurant_assets' and auth.role() = 'authenticated');
create policy "Authenticated Delete" on storage.objects
  for delete using (bucket_id = 'restaurant_assets' and auth.role() = 'authenticated');
create policy "Auth delete restaurant assets" on storage.objects
  for delete to authenticated using (bucket_id = 'restaurant_assets' and (storage.foldername(name))[1] = (
    select restaurant_id::text from public.profiles where user_id = auth.uid() limit 1
  ));
