# 라이선스 점검

모은 작품의 원 출처가 지금도 CC0/퍼블릭 도메인인지 다시 물어보고 **알리기만** 하는 도구예요. 작품을 숨기거나 지우지 않아요. `--save`를 줄 때만 결과를 `license` 스키마의 두 표에 쌓고, 기존 표(`public.*`)에는 쓰지 않아요. 코드는 `api/src/license/`에 있어요.

## 쓰는 법 (`api/`에서)

```
npm run check:license                       # DB의 모든 작품 (aic 제외), 파일로만 남김
npm run check:license -- --museum met --museum cleveland
npm run check:license -- --artworks 시험.json --out data/license-report
npm run check:terms                         # 약관 페이지가 바뀌었는지 (terms.json을 씀)
npm run check:terms -- --update             # 지금 페이지로 기준 지문을 다시 만듦
npm run check:license -- --save --terms data/license-report/terms.json   # 결과를 DB에 쌓기
```

- **환경 변수:** `LICENSE_DATABASE_URL`(점검 전용 계정 `license_checker`로 접속하는 주소, 작품 읽기와 저장 모두), `SMITHSONIAN_API_KEY`, `EUROPEANA_API_KEY`. 서비스 키나 `SUPABASE_*`는 쓰지 않아요. 미술관 키가 없으면 그 미술관만 `failed`예요.
- **접속:** `localhost`, `127.0.0.1`이 아니면 TLS로 접속하고 인증서를 검증해요(끄는 길 없음). 주소에 `sslmode=no-verify`나 `sslmode=disable`이 있으면 거절해요. 루트 인증서는 실행할 때 `NODE_EXTRA_CA_CERTS=파일`로 줘요. 작품을 읽은 뒤 연결을 닫고, 저장할 때 다시 연결해요.
- **실패 글:** 종류만 나와요: `설정 없음(변수 이름)`, `접속 실패`, `인증 실패`, `권한 없음`, `그 밖(SQLSTATE …)`. 주소, 계정, 비밀번호, DB가 준 글은 찍지 않아요.
- `--artworks`는 DB 대신 JSON 배열(`id, museum, external_id, title, artist, license, source_url`)을 읽어요(시험용).
- `--save`가 없으면 DB에 아무것도 쓰지 않아요. `--terms`는 `check:terms`가 쓴 `terms.json`이고, 그 `pages`가 `license.runs.terms`에 들어가요.
- 결과는 `--out`(기본 `data/license-report`, git에서 빠져 있음)에 써요. 화면에는 숫자만 나와요(공개 실행 기록용). `--save`면 미술관별 새로/계속/끝남 숫자가 더해져요.
- 종료 코드: 일부 실패는 0. DB를 못 읽었거나, 저장에 실패했거나(전부 되돌리고 결과 파일은 남김), 모든 미술관이 실패하면 1.

## 결과 표 (`supabase/migrations/0007_license_checks.sql`)

`public`이 아니라 `license` 스키마라서 공개 API와 anon 키로는 볼 수 없어요. 운영 DB에는 사람이 확인한 뒤 따로 적용해요(코드가 표를 만들지 않아요).

- `license.runs`: 점검 한 번에 한 줄. `museums`(미술관별 개수), `terms`(약관 페이지별 상태와 새 문장).
- `license.findings`: `closed`/`missing` 작품. 같은 작품은 `resolved_at`이 비어 있는 줄이 하나뿐이고, 매주 같은 줄을 이어 써요(`last_run_id`, 값, 제목 등을 갱신).
- 점검 전용 계정 `license_checker`: 작품은 필요한 열만 읽고, 위 두 표에만 써요. **만들어질 때는 `nologin`이라 비밀번호를 정하기 전에는 접속할 수 없어요.** 비밀번호는 저장소에 적지 않고, 운영자가 직접 정해 비밀 값으로만 넣어요.
- 되돌리기: `drop schema license cascade; drop owned by license_checker; drop role license_checker;`

### 저장 규칙 (한 트랜잭션)

1. `runs`에 한 줄을 넣어요.
2. 미술관마다(미술관 단위로 배열을 써서 질의 수는 작품 수와 무관해요):
   - `suspicious`이거나 오류로 끝난 미술관은 `findings`를 건드리지 않아요.
   - `closed`/`missing`이고 끝나지 않은 줄이 없으면 새 줄, 있고 판정이 같으면 그 줄을 이어 써요. 판정이 달라지면(`missing` → `closed`) 예전 줄에 `resolved_at`을 적고 새 줄을 넣어요.
   - `open`이면 `resolved_at`을 적어요. `failed`면 그대로 둬요.
   - 이번에 읽은 작품에 없고 `artwork_id`가 비어 있으면(우리 DB에서 지운 작품) `resolved_at`을 적어요.
3. `--museum`으로 일부만 돌리면 나머지 미술관의 줄은 건드리지 않아요.

화면의 "끝남"은 `resolved_at`을 적은 줄 수예요(판정이 바뀐 예전 줄도 포함). `report.json`의 `new`는 `--save`일 때 이번에 새로 들어간 줄이면 `true`, 아니면 `false`이고, `--save`가 없으면 `null`이에요.

## 멈춘 미술관에서 빠져나오기

- **연속 실패:** 한 미술관에서 작품 하나씩 묻는 요청이 20번 이어서 실패하면(재시도까지 한 것 기준) 더 묻지 않아요. 남은 작품은 `failed`, `error`는 "서버가 멈춘 것으로 보임". 404는 실패가 아니고, 한 번 성공하면 다시 0부터 세요. `confirm()`을 거치지 않는 요청은 `currentGuard().run(...)`으로 감싸요(rijks, aic가 그래요).
- **시간 제한:** 미술관마다 40분. 넘으면 새 요청을 하지 않고 남은 작품은 `failed`, `error`는 "시간 초과".
- 미술관끼리는 동시에 점검해요(한 미술관 안의 속도 제한은 그대로). 결과는 이름순이에요.
- 이렇게 끝난 미술관도 그때까지 확인한 `closed`/`missing`은 결과 파일에 나오지만, 오류가 있으므로 `findings` 표는 건드리지 않아요.

## 결과 읽기

`report.md`(한국어)와 `report.json`. 판정은 네 가지예요.

| 판정 | 뜻 |
|---|---|
| `open` | 지금도 공개 |
| `closed` | 작품은 있는데 공개가 아님. `value`에 원 출처의 값이 그대로 들어 있음 |
| `missing` | 원 출처에 작품이 없음(개별 확인에서 404 등) |
| `failed` | 확인하지 못함(시간 초과, 5xx, 429, 접속 불가, 키 없음). **closed/missing으로 세지 않음** |

`findings`에는 `closed`와 `missing`만 들어가요. 한 미술관에서 `closed`+`missing`이 50점을 넘고 2%도 넘으면 `suspicious`예요. 작품이 아니라 미술관의 자료 모양이 바뀌었을 수 있으니 먼저 원 출처를 직접 보세요.

Smithsonian은 한 시간 1,000번 제한 때문에 요청을 950번까지만 쓰고, 넘는 작품은 `failed`로 남아요(다음에 다시 돌리세요).

`terms.json`/`terms.md`에는 페이지별 `같음`/`바뀜`/`읽지 못함`과, 바뀐 페이지의 새 문장 글·사라진 문장 수가 있어요. 기준 지문은 `api/src/license/terms.json`에 있고(글은 올리지 않고 문장의 sha256 앞 16자만), 약관 변경을 확인한 뒤 `--update`로 갱신해요. 읽지 못한 페이지의 예전 지문은 지워지지 않아요.

## 미술관 추가하기

1. `api/src/license/museums/<이름>.ts`에 `Checker`를 써요: 그 미술관 작품 배열을 받아 `external_id`별 `{ status, value? }`의 `Map`을 돌려줘요. 목록으로 받을 수 있으면 목록에서 `open`을 모으고 `confirm()`(`common.ts`)으로 나머지를 하나씩 물어보세요. 목록에 없다는 것만으로 판정하면 안 돼요. 404만 `missing`, 나머지 오류는 `failed`예요.
2. `api/src/license/registry.ts`의 `CHECKERS`에 한 줄 추가해요.
3. 약관 페이지는 `terms.json`의 `pages`에 추가하고 `npm run check:terms -- --update`로 지문을 채워요.
4. `api/test/license.test.ts`에 가짜 `fetch`로 시험을 더해요.

DB에는 있는데 `CHECKERS`에 없는 미술관은 결과에 "확인 방법 없음"으로 적혀요. 오류 글에는 주소나 키를 넣지 마세요.
