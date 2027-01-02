-- #33: 미술관을 고른 목록을 마지막으로 본 작품 다음부터 이어 읽는 색인.
-- 만드는 동안 쓰기만 잠깐 기다리고 읽기는 그대로 된다. 되돌리기: drop index public.artworks_museum_id_idx;
create index if not exists artworks_museum_id_idx on public.artworks (museum, id);
