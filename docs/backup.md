# DB 백업과 되살리기

작품 자료(`artworks`, `wallpapers`)를 파일로 내려받고, 빈 DB에 되살려 개수를 비교합니다. 배경화면 이미지 파일(Storage)은 들어 있지 않습니다. 원본에서 다시 만들 수 있기 때문입니다.

## 백업

`api/.env`에 `SUPABASE_URL`과 `SUPABASE_SERVICE_ROLE_KEY`가 있으면 됩니다. 수집할 때 쓰는 값과 같고, DB 비밀번호는 필요 없습니다.

```bash
cd api && npm run backup
```

`backups/museum-날짜/`에 작품, 배경화면, 미술관별 개수가 생깁니다. 이 폴더는 깃에 올라가지 않습니다. 다른 곳에도 한 벌 복사해 둡니다. 작품을 수집하는 동안에는 개수가 맞지 않아 멈추니 끝난 뒤에 돌립니다.

DB를 바꾸기 전과 수집을 크게 돌린 뒤에 한 번씩 합니다.

### DB에 직접 접속해서 백업하기

`pg_dump`가 있고 접속 주소를 알면 이 방법이 더 빠릅니다.

1. `pg_dump`와 `psql`을 설치합니다. 맥은 `brew install postgresql@17`입니다. 버전이 운영 DB보다 낮으면 백업이 거절됩니다.
2. Supabase 화면 위쪽의 **Connect**에서 **Session pooler** 주소를 복사해 `api/.env`에 `DATABASE_URL`로 적습니다. 비밀번호가 들어 있으니 저장소, 이슈, 채팅에 붙이지 않습니다.
3. 실행하면 `backups/museum-날짜.dump`와 `.counts`가 생깁니다.

```bash
set -a; source api/.env; set +a
scripts/backup-db.sh
```

## 되살려 보기

```bash
createdb museum_restore
RESTORE_URL=postgresql://localhost/museum_restore scripts/restore-db.sh backups/museum-날짜
dropdb museum_restore
```

PostgreSQL이 설치돼 있어야 합니다. `.dump` 파일이면 끝에 `.dump`까지 적습니다. "개수가 백업과 같습니다"가 나오면 쓸 수 있는 백업입니다. 테이블이 하나라도 있는 DB에는 되살리지 않고 멈춥니다.

## 정말 되살려야 할 때

1. Supabase에서 새 프로젝트를 만들고, 그 주소를 `RESTORE_URL`로 넣어 위 명령을 실행합니다.
2. 개수가 맞으면 Fly.io의 `SUPABASE_URL`, `SUPABASE_ANON_KEY`와 `api/.env`를 새 프로젝트 값으로 바꿉니다.
3. 작품 주소(id)는 그대로라 공유된 링크가 계속 열립니다.
