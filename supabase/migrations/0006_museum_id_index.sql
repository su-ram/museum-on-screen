-- Keyset paging per museum: `where museum = $1 and id > $cursor order by id`.
-- NOTE: apply by hand on production (create index concurrently cannot run inside a transaction block).
create index if not exists artworks_museum_id_idx on public.artworks (museum, id);
