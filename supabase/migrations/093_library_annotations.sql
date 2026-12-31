-- Library phase 2: bookmarks and highlights (with comments) made while reading, and where each person stopped reading.
-- Everything is private to its owner; a note can only be put on the owner's own library item.

alter table public.library_items add column if not exists last_location text check (last_location is null or char_length(last_location) <= 600);
alter table public.library_items add column if not exists last_read_at timestamptz;

create table if not exists public.library_annotations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  item_id uuid not null references public.library_items(id) on delete cascade,
  kind text not null check (kind in ('bookmark','highlight')),
  -- PDF: the page number as text. EPUB: the CFI of the place or the selected passage.
  location text not null check (char_length(location) between 1 and 600),
  page integer check (page is null or page between 1 and 100000),
  label text check (label is null or char_length(label) <= 200),
  quote text check (quote is null or char_length(quote) <= 3000),
  comment text check (comment is null or char_length(comment) <= 3000),
  color text not null default 'yellow' check (color in ('yellow','green','blue','pink')),
  -- PDF highlights: boxes as fractions of the page, [[x, y, w, h], ...]
  rects jsonb check (rects is null or (jsonb_typeof(rects) = 'array' and jsonb_array_length(rects) <= 200)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists library_annotations_item_idx on public.library_annotations (item_id, created_at);
create index if not exists library_annotations_owner_idx on public.library_annotations (owner_id);

create or replace function public.library_annotations_touch() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.owner_id := old.owner_id;
  new.item_id := old.item_id;
  return new;
end $$;
drop trigger if exists library_annotations_touch on public.library_annotations;
create trigger library_annotations_touch before update on public.library_annotations for each row execute function public.library_annotations_touch();

alter table public.library_annotations enable row level security;

drop policy if exists "library_annotations_select_own" on public.library_annotations;
create policy "library_annotations_select_own" on public.library_annotations for select to authenticated using (owner_id = auth.uid());
drop policy if exists "library_annotations_insert_own" on public.library_annotations;
create policy "library_annotations_insert_own" on public.library_annotations for insert to authenticated
  with check (owner_id = auth.uid() and exists (select 1 from public.library_items i where i.id = item_id and i.owner_id = auth.uid()));
drop policy if exists "library_annotations_update_own" on public.library_annotations;
create policy "library_annotations_update_own" on public.library_annotations for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists "library_annotations_delete_own" on public.library_annotations;
create policy "library_annotations_delete_own" on public.library_annotations for delete to authenticated using (owner_id = auth.uid());

revoke all on public.library_annotations from anon;
grant select, insert, update, delete on public.library_annotations to authenticated;
