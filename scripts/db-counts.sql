-- 백업과 되살린 DB를 비교할 때 쓰는 개수. 순서는 DB의 언어 설정과 상관없이 같아야 한다.
select line from (
  select 'artworks ' || museum || ' ' || count(*) as line from public.artworks group by museum
  union all select 'artworks 전체 ' || count(*) from public.artworks
  union all select 'wallpapers 전체 ' || count(*) from public.wallpapers
) c order by line collate "C";
