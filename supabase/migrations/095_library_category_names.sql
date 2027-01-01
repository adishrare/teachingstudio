-- Library: a person can rename the categories the app suggests. The names are theirs alone; the category ids stay the same.

create table if not exists public.library_category_names (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category text not null check (category ~ '^[a-z][a-z0-9-]{0,39}$'),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  updated_at timestamptz not null default now(),
  primary key (owner_id, category)
);

create or replace function public.library_category_names_touch() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.owner_id := old.owner_id;
  new.category := old.category;
  return new;
end $$;
drop trigger if exists library_category_names_touch on public.library_category_names;
create trigger library_category_names_touch before update on public.library_category_names for each row execute function public.library_category_names_touch();

alter table public.library_category_names enable row level security;

drop policy if exists "library_category_names_select_own" on public.library_category_names;
create policy "library_category_names_select_own" on public.library_category_names for select to authenticated using (owner_id = auth.uid());
drop policy if exists "library_category_names_insert_own" on public.library_category_names;
create policy "library_category_names_insert_own" on public.library_category_names for insert to authenticated with check (owner_id = auth.uid());
drop policy if exists "library_category_names_update_own" on public.library_category_names;
create policy "library_category_names_update_own" on public.library_category_names for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists "library_category_names_delete_own" on public.library_category_names;
create policy "library_category_names_delete_own" on public.library_category_names for delete to authenticated using (owner_id = auth.uid());

revoke all on public.library_category_names from anon;
grant select, insert, update, delete on public.library_category_names to authenticated;
