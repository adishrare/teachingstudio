/**
 * Migration 077: the App Store is a page anyone may browse. This one function lists the active apps for a visitor who is not signed in.
 * It returns only what a shop window shows (name, line, description, price, icon, audience) and nothing about any person.
 * Installing, ordering and opening an app still need a signed-in account (migration 076).
 */
create or replace function public.store_public_list() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', a.code, 'name', a.name, 'tagline', a.tagline, 'description', a.description, 'category', a.category,
    'icon', a.icon, 'price', a.price_inr, 'audience', a.audience) order by a.sort, a.name), '[]'::jsonb)
  from public.store_apps a where a.active;
$$;
revoke all on function public.store_public_list() from public, anon, authenticated;
grant execute on function public.store_public_list() to anon, authenticated;
