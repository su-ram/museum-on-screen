-- #24: 제목·작가 부분 일치 검색(ILIKE '%단어%')이 전체 작품을 훑지 않게 하는 trigram 색인.
-- 만드는 동안 쓰기만 잠깐 기다리고 읽기는 그대로 된다. 되돌리기: drop index public.artworks_trgm_idx;
create extension if not exists pg_trgm;
create index if not exists artworks_trgm_idx on public.artworks
  using gin (title gin_trgm_ops, artist gin_trgm_ops);
analyze public.artworks;
