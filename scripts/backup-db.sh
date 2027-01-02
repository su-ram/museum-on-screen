#!/usr/bin/env bash
# 작품 자료(artworks, wallpapers)를 파일 하나로 내려받는다. 읽기만 하고 DB를 바꾸지 않는다.
# 쓰는 법과 준비는 docs/backup.md 에 있다.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${DATABASE_URL:?DATABASE_URL 이 없습니다. docs/backup.md 의 준비를 먼저 해 주세요}"

mkdir -p backups
chmod 700 backups
out="backups/museum-$(date +%Y%m%d-%H%M%S)"
trap 'rm -f "$out.dump.part" "$out.counts.part"' EXIT

# 개수를 파일과 함께 남겨, 되살린 뒤 비교한다.
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -qAt -f scripts/db-counts.sql > "$out.counts.part"
pg_dump "$DATABASE_URL" --format=custom --data-only --no-owner --no-privileges \
  --table=public.artworks --table=public.wallpapers --file="$out.dump.part"
pg_restore --list "$out.dump.part" > /dev/null # 읽을 수 있는 파일인지
mv "$out.counts.part" "$out.counts"
mv "$out.dump.part" "$out.dump"

cat "$out.counts"
echo "저장했습니다: $out.dump ($(du -h "$out.dump" | cut -f1))"
