-- #124: 매주 하는 라이선스 점검의 결과를 담는 곳. 사이트가 쓰는 anon 키로는 읽을 수 없다.
-- 기존 표는 바꾸지 않는다. 되돌리기:
--   drop schema license cascade; drop owned by license_checker; drop role license_checker;
create schema license;

-- 점검 한 번에 한 줄. museums = 미술관별 개수, terms = 약관 페이지별 상태와 새 문장.
create table license.runs (
  id          bigint generated always as identity primary key,
  started_at  timestamptz not null,
  finished_at timestamptz not null,
  museums     jsonb not null,
  terms       jsonb not null default '[]'
);

-- 공개가 끝났거나(closed) 원 출처에서 사라진(missing) 작품. 매주 새로 쌓지 않고 같은 줄을 이어 쓴다.
create table license.findings (
  id           bigint generated always as identity primary key,
  museum       text not null,
  external_id  text not null,
  artwork_id   uuid references public.artworks (id) on delete set null,
  title        text not null,
  artist       text not null,
  source_url   text not null,
  status       text not null constraint findings_status_check check (status in ('closed', 'missing')),
  source_value text,                                          -- 원 출처에 적힌 값 (예: Copyrighted)
  first_run_id bigint not null references license.runs (id),  -- 처음 보인 점검
  last_run_id  bigint not null references license.runs (id),  -- 마지막으로 보인 점검
  resolved_at  timestamptz                                    -- 다시 공개됐거나 우리 DB에서 빠진 때
);
-- 작품마다 끝나지 않은 줄은 하나뿐이다.
create unique index findings_unresolved_idx on license.findings (museum, external_id) where resolved_at is null;

-- 점검 전용 계정. 작품은 읽기만 하고, 쓰기는 위의 두 표에만 된다. 비밀번호를 정하기 전에는 접속할 수 없다.
do $$ begin
  if not exists (select from pg_roles where rolname = 'license_checker') then create role license_checker nologin; end if;
end $$;
alter role license_checker set statement_timeout = '30s';
grant usage on schema public, license to license_checker;
grant select (id, museum, external_id, title, artist, license, source_url) on public.artworks to license_checker;
grant select, insert on license.runs to license_checker;
grant select, insert, update on license.findings to license_checker;
