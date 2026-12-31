-- Library phase 3: side notes (with a captured figure or picture) and pen drawings on PDF pages.
-- Same table as bookmarks and highlights, so everything stays private to its owner and goes with its book.

alter table public.library_annotations drop constraint if exists library_annotations_kind_check;
alter table public.library_annotations add constraint library_annotations_kind_check check (kind in ('bookmark','highlight','note','drawing'));

-- A picture kept with a note: a small JPEG, PNG or WebP as a data address.
alter table public.library_annotations add column if not exists image text;
alter table public.library_annotations drop constraint if exists library_annotations_image_check;
alter table public.library_annotations add constraint library_annotations_image_check
  check (image is null or (char_length(image) <= 600000 and image ~ '^data:image/(jpeg|png|webp);base64,'));

-- Pen strokes of one page, as fractions of the page: [{"c":"#dc2626","w":3,"p":[[x,y],...]}, ...]
alter table public.library_annotations add column if not exists strokes jsonb;
alter table public.library_annotations drop constraint if exists library_annotations_strokes_check;
alter table public.library_annotations add constraint library_annotations_strokes_check
  check (strokes is null or (jsonb_typeof(strokes) = 'array' and jsonb_array_length(strokes) <= 3000 and octet_length(strokes::text) <= 1500000));

-- One drawing per page of a book.
create unique index if not exists library_annotations_drawing_page_idx on public.library_annotations (item_id, page) where kind = 'drawing';
