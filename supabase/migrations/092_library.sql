-- Migration 092: the personal Library (teachers and students). Each person's own books, papers and journals, kept in their own Google Drive;
-- this table holds only the details (title, authors, identifiers, category, cover) and where the file is. Nobody else can see a row.
create table if not exists public.library_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null default 'book' check (kind in ('book','paper','journal','thesis','standard','other')),
  title text not null check (char_length(title) between 1 and 500),
  authors text[] not null default '{}' check (cardinality(authors) <= 40),
  isbn text check (isbn is null or isbn ~ '^[0-9]{9}[0-9Xx]$|^[0-9]{13}$'),
  doi text check (doi is null or (char_length(doi) <= 200 and doi ~ '^10\.[0-9]{4,9}/\S+$')),
  year integer check (year is null or year between 1000 and 2200),
  publisher text check (publisher is null or char_length(publisher) <= 300),
  journal text check (journal is null or char_length(journal) <= 300),
  edition text check (edition is null or char_length(edition) <= 100),
  language text check (language is null or char_length(language) <= 40),
  pages integer check (pages is null or pages between 1 and 100000),
  abstract text check (abstract is null or char_length(abstract) <= 5000),
  subjects text[] not null default '{}' check (cardinality(subjects) <= 40),
  category text not null default 'other' check (char_length(category) <= 60),
  category_manual boolean not null default false,
  tags text[] not null default '{}' check (cardinality(tags) <= 40),
  cover_url text check (cover_url is null or (char_length(cover_url) <= 150000 and (cover_url ~ '^https://' or cover_url ~ '^data:image/(jpeg|png|webp);base64,'))),
  file_path text not null check (char_length(file_path) <= 300),
  file_name text not null check (char_length(file_name) <= 300),
  file_type text not null check (file_type in ('pdf','epub')),
  file_size bigint not null default 0 check (file_size >= 0),
  metadata_source text check (metadata_source is null or char_length(metadata_source) <= 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists library_items_owner_idx on public.library_items (owner_id, created_at desc);
create unique index if not exists library_items_owner_file_idx on public.library_items (owner_id, file_path);

create or replace function public.library_items_touch() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.owner_id := old.owner_id; -- the owner never changes
  return new;
end $$;
drop trigger if exists library_items_touch on public.library_items;
create trigger library_items_touch before update on public.library_items for each row execute function public.library_items_touch();

alter table public.library_items enable row level security;

drop policy if exists "library_items_select_own" on public.library_items;
create policy "library_items_select_own" on public.library_items for select to authenticated using (owner_id = auth.uid());
drop policy if exists "library_items_insert_own" on public.library_items;
create policy "library_items_insert_own" on public.library_items for insert to authenticated with check (owner_id = auth.uid());
drop policy if exists "library_items_update_own" on public.library_items;
create policy "library_items_update_own" on public.library_items for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists "library_items_delete_own" on public.library_items;
create policy "library_items_delete_own" on public.library_items for delete to authenticated using (owner_id = auth.uid());

revoke all on public.library_items from anon;
grant select, insert, update, delete on public.library_items to authenticated;
