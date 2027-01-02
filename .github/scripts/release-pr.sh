#!/usr/bin/env bash
# release 를 MAIN 에 맞추고, release 를 MAIN 으로 보내는 배포 PR을 만들거나 고친다.
# 모든 브랜치를 내려받은 저장소(fetch-depth: 0) 안에서 실행한다.
#   REPO    owner/name
#   MAIN    운영 브랜치
#   CREATE  true 면 열린 배포 PR이 없을 때 새로 만든다. 아니면 열린 PR의 내용만 고친다.
#   SITE    배포되는 주소 (본문에 적는다)
set -euo pipefail
: "${REPO:?}" "${MAIN:?}" "${CREATE:?}" "${SITE:?}"
owner=${REPO%/*}

# 깃헙 토큰이 만든 커밋에는 테스트가 저절로 돌지 않는다. 테스트 기록이 없는 커밋이면 직접 시작한다.
ensure_test() { # 브랜치 커밋
  if [ "$(gh api "repos/$REPO/commits/$2/check-runs?check_name=test" --jq .total_count)" = 0 ]; then
    gh api "repos/$REPO/actions/workflows/test.yml/dispatches" -f ref="$1" --silent
    echo "$1 의 테스트를 시작했습니다."
  fi
}

main=$(git rev-parse "origin/$MAIN")
if ! head=$(git rev-parse -q --verify origin/release); then
  gh api "repos/$REPO/git/refs" -f ref=refs/heads/release -f sha="$main" --silent
  echo "release 브랜치를 만들었습니다."
  exit 0
fi

# MAIN 에만 있는 변경(바로 고친 급한 수정, squash 병합)이 있으면 release 에 합친다.
base=$(git merge-base "$main" "$head")
leveled=false
if [ "$(git rev-parse "$main^{tree}")" != "$(git rev-parse "$base^{tree}")" ]; then
  if [ "$base" = "$head" ]; then
    gh api -X PATCH "repos/$REPO/git/refs/heads/release" -f sha="$main" --silent && leveled=true
  else
    gh api "repos/$REPO/merges" -f base=release -f head="$MAIN" -f commit_message="$MAIN 변경을 release에 합치기" --silent && leveled=true
  fi
  if [ "$leveled" = true ]; then
    echo "$MAIN 변경을 release 에 합쳤습니다."
    git fetch -q origin +refs/heads/release:refs/remotes/origin/release
    head=$(git rev-parse origin/release)
  else
    # 충돌이 나거나 브랜치 규칙이 막으면 사람이 병합할 PR로 올린다.
    open=$(gh api "repos/$REPO/pulls?state=open&base=release&head=$owner:$MAIN" --jq length)
    if [ "$open" = 0 ]; then
      gh api "repos/$REPO/pulls" -f base=release -f head="$MAIN" -f title="$MAIN 변경을 release로 가져오기" \
        -f body="\`$MAIN\`에 바로 들어간 변경이 아직 \`release\`에 없습니다. 자동으로 합치지 못해 PR로 올립니다. 병합해도 배포되지 않습니다. 충돌이 있으면 풀고, **Create a merge commit**으로 병합해 주세요." \
        --jq '"새 PR: " + .html_url'
    fi
    ensure_test "$MAIN" "$main"
  fi
fi

# 합쳐도 MAIN 의 파일이 그대로면 배포할 것이 없다. (커밋 수로 세면 squash 병합 뒤에 틀린다)
merged=$(git merge-tree --write-tree "$main" "$head") || merged=conflict
if [ "$merged" = "$(git rev-parse "$main^{tree}")" ]; then
  echo "새로 배포할 변경이 없습니다."
  exit 0
fi

number=$(gh api "repos/$REPO/pulls?state=open&base=$MAIN&head=$owner:release" --jq '.[0].number // empty')
if [ -z "$number" ] && [ "$CREATE" != true ]; then
  echo "열린 배포 PR이 없습니다. 다음 예약 실행 때 만듭니다."
  exit 0
fi

# 지난 배포 PR에 들어 있던 커밋은 이미 배포됐다. squash 로 병합하면 커밋이 MAIN 에 그대로 남지 않아 따로 뺀다.
range=("$main..$head")
deployed=$(gh api "repos/$REPO/pulls?state=closed&base=$MAIN&head=$owner:release" --jq 'map(select(.merged_at != null))[0].head.sha // empty')
if [ -n "$deployed" ] && git cat-file -e "$deployed^{commit}" 2>/dev/null; then range+=("^$deployed"); fi
mapfile -t commits < <(git log --first-parent --format=%H "${range[@]}")

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
touch "$work/list" "$work/closes" "$work/seen"
for sha in "${commits[@]}"; do
  # MAIN 을 release 에 맞춰 넣은 병합은 새 변경이 아니다.
  if second=$(git rev-parse -q --verify "$sha^2") && git merge-base --is-ancestor "$second" "$main"; then continue; fi
  gh api "repos/$REPO/commits/$sha/pulls" \
    --jq '[.[] | select(.merged_at != null and .base.ref == "release")][0] // empty' > "$work/pr.json"
  if [ -s "$work/pr.json" ]; then
    n=$(jq -r .number "$work/pr.json")
    grep -qx "$n" "$work/seen" && continue
    echo "$n" >> "$work/seen"
    title=$(jq -r .title "$work/pr.json")
    ref="#$n"
    jq -r '.body // ""' "$work/pr.json" \
      | { grep -oiE '\b(close[sd]?|fix(es|ed)?|resolve[sd]?):? +#[0-9]+' || true; } \
      | { grep -oE '[0-9]+$' || true; } >> "$work/closes"
  else
    title=$(git log -1 --format=%s "$sha")
    ref=$(git rev-parse --short "$sha")
  fi
  # 제목에 든 @이름, #번호, HTML 이 알림이나 링크가 되지 않게 한다.
  title=$(printf '%s' "$title" | sed -e 's/</\&lt;/g' -e $'s/@/@\u200b/g' -e $'s/#/#\u200b/g')
  echo "- $title ($ref)" >> "$work/list"
done
count=$(wc -l < "$work/list" | tr -d ' ')

{
  echo "병합하면 운영 서버($SITE)에 바로 배포됩니다."
  echo
  echo "## 배포될 변경"
  echo
  head -n 100 "$work/list"
  [ "$count" -le 100 ] || echo "- 그 밖에 $((count - 100))건"
  [ "$count" -gt 0 ] || echo "- 아래 Files changed 를 봐 주세요."
  echo
  if [ "$merged" = conflict ]; then
    echo "> [!WARNING]"
    echo "> \`$MAIN\`과 충돌합니다. 충돌을 풀어야 병합할 수 있습니다."
    echo
  fi
  if ! git diff --quiet "$main...$head" -- supabase/migrations; then
    echo "> [!IMPORTANT]"
    echo "> 데이터베이스 변경이 들어 있습니다. 배포가 대신 실행하지 않으니, 병합 전에 직접 실행해 주세요."
    # shellcheck disable=SC2016
    git diff --name-only "$main...$head" -- supabase/migrations | sed 's/.*/> - `&`/'
    echo
  fi
  if [ -s "$work/closes" ]; then
    echo "## 병합하면 닫히는 이슈"
    echo
    sort -nu "$work/closes" | sed 's/.*/- Closes #&/'
    echo
  fi
  echo "되돌리는 방법은 [docs/release.md](https://github.com/$REPO/blob/$MAIN/docs/release.md)에 있습니다."
} > "$work/body.md"
title="배포 $(TZ=Asia/Seoul date +%F): 변경 ${count}건"

if [ -n "$number" ]; then
  gh api -X PATCH "repos/$REPO/pulls/$number" -f title="$title" -F body=@"$work/body.md" --jq '"고친 PR: " + .html_url'
else
  gh api "repos/$REPO/pulls" -f base="$MAIN" -f head=release -f title="$title" -F body=@"$work/body.md" --jq '"새 PR: " + .html_url'
fi

# release 에 푸시되어 실행됐다면 그 푸시가 이미 테스트를 시작했다.
if [ "${GITHUB_REF_NAME:-}" != release ] || [ "$leveled" = true ]; then ensure_test release "$head"; fi
