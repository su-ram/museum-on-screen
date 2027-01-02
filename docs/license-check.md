# 라이선스 점검

모은 작품의 원 출처가 지금도 CC0/퍼블릭 도메인인지 다시 물어보고 **알리기만** 하는 도구예요. 작품을 숨기거나 지우거나 DB에 쓰지 않아요. 코드는 `api/src/license/`에 있어요.

## 쓰는 법 (`api/`에서)

```
npm run check:license                       # DB의 모든 작품 (aic 제외)
npm run check:license -- --museum met --museum cleveland
npm run check:license -- --artworks 시험.json --previous 지난/report.json --out data/license-report
npm run check:terms                         # 약관 페이지가 바뀌었는지
npm run check:terms -- --update             # 지금 페이지로 기준 지문을 다시 만듦
```

- DB는 `SUPABASE_URL`, `SUPABASE_ANON_KEY`만 써요(서비스 키 불필요). 미술관 키는 `SMITHSONIAN_API_KEY`, `EUROPEANA_API_KEY`. 키가 없으면 그 미술관만 `failed`예요.
- `--artworks`는 DB 대신 JSON 배열(`id, museum, external_id, title, artist, license, source_url`)을 읽어요(시험용).
- 결과는 `--out`(기본 `data/license-report`, git에서 빠져 있음)에 써요. 화면에는 미술관별 숫자만 나와요(공개 실행 기록용).
- 종료 코드: 일부 실패는 0, DB를 못 읽었거나 모든 미술관이 실패하면 1.

## 결과 읽기

`report.md`(한국어)와 `report.json`. 판정은 네 가지예요.

| 판정 | 뜻 |
|---|---|
| `open` | 지금도 공개 |
| `closed` | 작품은 있는데 공개가 아님. `value`에 원 출처의 값이 그대로 들어 있음 |
| `missing` | 원 출처에 작품이 없음(개별 확인에서 404 등) |
| `failed` | 확인하지 못함(시간 초과, 5xx, 429, 접속 불가, 키 없음). **closed/missing으로 세지 않음** |

`findings`에는 `closed`와 `missing`만 들어가요. `--previous`로 지난 `report.json`을 주면 지난번에도 있던 항목은 `new: false`예요(주지 않으면 모두 `true`). 한 미술관에서 `closed`+`missing`이 50점을 넘고 2%도 넘으면 `suspicious`예요. 작품이 아니라 미술관의 자료 모양이 바뀌었을 수 있으니 먼저 원 출처를 직접 보세요.

Smithsonian은 한 시간 1,000번 제한 때문에 요청을 950번까지만 쓰고, 넘는 작품은 `failed`로 남아요(다음에 다시 돌리세요).

`terms.json`/`terms.md`에는 페이지별 `같음`/`바뀜`/`읽지 못함`과, 바뀐 페이지의 새 문장 글·사라진 문장 수가 있어요. 기준 지문은 `api/src/license/terms.json`에 있고(글은 올리지 않고 문장의 sha256 앞 16자만), 약관 변경을 확인한 뒤 `--update`로 갱신해요. 읽지 못한 페이지의 예전 지문은 지워지지 않아요.

## 미술관 추가하기

1. `api/src/license/museums/<이름>.ts`에 `Checker`를 써요: 그 미술관 작품 배열을 받아 `external_id`별 `{ status, value? }`의 `Map`을 돌려줘요. 목록으로 받을 수 있으면 목록에서 `open`을 모으고 `confirm()`(`common.ts`)으로 나머지를 하나씩 물어보세요. 목록에 없다는 것만으로 판정하면 안 돼요. 404만 `missing`, 나머지 오류는 `failed`예요.
2. `api/src/license/registry.ts`의 `CHECKERS`에 한 줄 추가해요.
3. 약관 페이지는 `terms.json`의 `pages`에 추가하고 `npm run check:terms -- --update`로 지문을 채워요.
4. `api/test/license.test.ts`에 가짜 `fetch`로 시험을 더해요.

DB에는 있는데 `CHECKERS`에 없는 미술관은 결과에 "확인 방법 없음"으로 적혀요. 오류 글에는 주소나 키를 넣지 마세요.
