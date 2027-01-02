#!/usr/bin/env bash
# 백업 파일을 빈 DB에 되살리고, 백업할 때의 개수와 같은지 본다.
#   RESTORE_URL=postgresql://localhost/museum_restore scripts/restore-db.sh backups/museum-날짜
# npm run backup 이 만든 폴더와 backup-db.sh 가 만든 .dump 파일을 모두 받는다.
set -euo pipefail
dump="$(cd "$(dirname "${1:?백업을 적어 주세요}")" && pwd)/$(basename "$1")"
if [ -d "$dump" ]; then counts="$dump/counts"; else counts="${dump%.dump}.counts"; fi
cd "$(dirname "$0")/.."
# 운영 DB를 실수로 덮지 않게 DATABASE_URL 은 쓰지 않는다.
: "${RESTORE_URL:?RESTORE_URL(빈 DB 주소)이 없습니다}"
run() { psql "$RESTORE_URL" -X -v ON_ERROR_STOP=1 -qAt "$@"; }
test -s "$counts" || { echo "개수 파일이 없습니다: $counts"; exit 1; }

if [ "$(run -c "select count(*) from pg_tables where schemaname = 'public'")" != 0 ]; then
  echo "빈 DB가 아니라서 멈춥니다. 테이블이 없는 새 DB를 써 주세요."
  exit 1
fi
for f in supabase/migrations/*.sql; do run -f "$f"; done
if [ -d "$dump" ]; then
  for table in artworks wallpapers; do # wallpapers 가 artworks 를 가리키므로 이 순서
    # 저절로 계산되는 열(aspect_ratio)은 넣을 수 없어 뺀다.
    columns="$(run -c "select string_agg(quote_ident(column_name), ',') from information_schema.columns where table_schema = 'public' and table_name = '$table' and is_generated = 'NEVER'")"
    # 한 줄이 JSON 하나다. JSON 에 나올 수 없는 제어 문자를 구분자로 써서 줄을 그대로 읽는다.
    gunzip -c "$dump/$table.ndjson.gz" | run --single-transaction \
      -c 'create temp table backup_lines (line jsonb)' \
      -c "copy backup_lines from stdin with (format csv, quote e'\\x01', delimiter e'\\x02')" \
      -c "insert into public.$table ($columns) select $columns from backup_lines, jsonb_populate_record(null::public.$table, line)"
  done
else
  pg_restore --dbname="$RESTORE_URL" --data-only --no-owner --no-privileges --exit-on-error --single-transaction "$dump"
fi
run -c 'analyze'

if diff "$counts" <(run -f scripts/db-counts.sql); then
  cat "$counts"
  echo "되살린 DB의 개수가 백업과 같습니다."
else
  echo "개수가 다릅니다(왼쪽이 백업, 오른쪽이 되살린 DB)."
  exit 1
fi
