-- Library: a person can add their own categories (with words that sort books into them) and put suggested ones away.
-- Own categories are rows with an id like "c-ab12cd34"; a suggested category put away is a row with hidden = true.

alter table public.library_category_names add column if not exists hidden boolean not null default false;
alter table public.library_category_names add column if not exists keywords text[] not null default '{}';
alter table public.library_category_names drop constraint if exists library_category_names_keywords_check;
alter table public.library_category_names add constraint library_category_names_keywords_check check (cardinality(keywords) <= 20);
