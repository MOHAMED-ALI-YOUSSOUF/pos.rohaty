-- ÉTAPE 2 sur 2 : à appliquer seulement APRÈS le déploiement de la nouvelle version.
-- L'ancienne version écrit directement dans ces tables : elle ne pourrait plus vendre.

-- Ventes et paiements ne passent plus que par create_order, pay_order et cancel_order.
drop policy "Staff can manage orders of their restaurant" on public.orders;
create policy "Staff can view orders of their restaurant" on public.orders
  for select to authenticated using (restaurant_id = (select public.get_my_restaurant_id()));

drop policy "Staff can manage order items of their restaurant" on public.order_items;
create policy "Staff can view order items of their restaurant" on public.order_items
  for select to authenticated using (exists (
    select 1 from public.orders o
    where o.id = order_items.order_id and o.restaurant_id = (select public.get_my_restaurant_id())
  ));

drop policy "Staff can manage payments of their restaurant" on public.payments;
create policy "Staff can view payments of their restaurant" on public.payments
  for select to authenticated using (restaurant_id = (select public.get_my_restaurant_id()));

revoke insert, update, delete on public.orders, public.order_items, public.payments from authenticated;

-- L'inscription ne passe plus que par create_restaurant.
drop policy "Authenticated users can create restaurant" on public.restaurants;
drop policy "Users can create their own profile" on public.profiles;
drop function public.restaurant_has_no_profile(uuid);
revoke insert, delete on public.restaurants from authenticated;
revoke insert, update, delete on public.profiles from authenticated;
