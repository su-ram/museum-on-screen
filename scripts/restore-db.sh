#!/usr/bin/env bash
# 백업 파일을 빈 DB에 되살리고, 백업할 때의 개수와 같은지 본다.
#   RESTORE_URL=postgresql://localhost/museum_restore scripts/restore-db.sh backups/museum-날짜.dump
set -euo pipefail
dump="$(cd "$(dirname "${1:?백업 파일을 적어 주세요}")" && pwd)/$(basename "$1")"
counts="${dump%.dump}.counts"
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
pg_restore --dbname="$RESTORE_URL" --data-only --no-owner --no-privileges --exit-on-error --single-transaction "$dump"
run -c 'analyze'

if diff "$counts" <(run -f scripts/db-counts.sql); then
  cat "$counts"
  echo "되살린 DB의 개수가 백업과 같습니다."
else
  echo "개수가 다릅니다(왼쪽이 백업, 오른쪽이 되살린 DB)."
  exit 1
fi
