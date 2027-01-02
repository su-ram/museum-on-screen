# 배포하는 방법

평소 변경은 `release`에 모으고, 아침마다 올라오는 배포 PR을 병합하면 운영(https://museum-on-screen.fly.dev)에 배포됩니다.

```
작업 브랜치 ──PR──▶ release ──매일 아침 배포 PR──▶ master ──자동──▶ Fly.io
```

## 처음 한 번

이 앱만 배포할 수 있는 토큰을 만들어 저장소 비밀 값으로 바로 넣습니다. 토큰은 화면이나 파일에 남지 않습니다.

```bash
fly tokens create deploy -a museum-on-screen | gh secret set FLY_API_TOKEN -R su-ram/museum-on-screen
```

## 평소

1. PR은 `release`로 보냅니다. `agent` 라벨로 만든 PR도 `release`로 갑니다.
2. 매일 오전 8시 무렵 `release`에 새 변경이 있으면 배포 PR이 올라옵니다. 없으면 올라오지 않고, 이미 열려 있으면 그 PR이 고쳐집니다.
3. 배포 PR은 **Create a merge commit**으로 병합합니다. 병합하면 `Fly Deploy`가 배포하고 서버가 답하는지 확인합니다.
4. 새 서버가 켜져 DB까지 닿아야(`/api/health`) 방문자가 새 버전으로 넘어갑니다. 통과하지 못하면 배포가 실패하고 이전 버전이 계속 답합니다.

- 기본 브랜치는 `master` 그대로입니다. 예약 실행과 이슈 라벨은 기본 브랜치의 워크플로로 돌기 때문입니다.
- PR에 `Closes #번호`를 적으면 `release`에 병합할 때가 아니라 배포 PR을 병합할 때 이슈가 닫힙니다.
- 예약은 7시 50분입니다. 정각에는 깃헙이 붐벼 늦거나 빠질 수 있어서이고, 그래도 늦을 수 있습니다. 바로 만들려면 `gh workflow run release-pr.yml -R su-ram/museum-on-screen`을 실행합니다.
- 배포만 다시 하려면 Actions 탭의 `Fly Deploy`에서 **Run workflow**를 누릅니다. 지금 `master`이 배포됩니다.
- 배포는 한 번에 하나씩 돌고, 실패하면 병합한 PR에 댓글이 달립니다.
- 데이터베이스 변경(`supabase/migrations`)은 배포가 실행하지 않습니다. 들어 있으면 배포 PR에 표시됩니다.
- 공개 저장소에서 60일 동안 활동이 없으면 깃헙이 예약 실행을 끕니다. Actions 탭에서 다시 켤 수 있습니다.

## 병합 전 테스트

`Test`가 모든 PR의 모든 커밋에 돕니다. 사람이 올린 PR, 에이전트 PR, 배포 PR 모두입니다.

- **병합 막기:** `master`와 `release`에 병합 규칙을 켜면, `test`가 실패했거나 아직 없을 때 병합 단추가 막힙니다. 규칙은 저장소 Settings > Rules에 있습니다.
- **급해서 테스트를 기다릴 수 없을 때:** 저장소 관리자는 PR에서 **Merge without waiting for requirements to be met**를 체크하면 병합할 수 있습니다. 그래도 `Fly Deploy`는 테스트를 한 번 더 돌리고, 실패하면 배포하지 않습니다.
- **승인 단추:** 깃헙이 자동으로 만든 PR에는 "Approve workflows to run"이 보일 수 있습니다. 테스트는 따로 시작되므로 누르지 않아도 됩니다. 테스트가 끝났는데도 병합이 막혀 있으면 누르세요. 그러면 테스트가 PR의 검사로 한 번 더 돕니다.
- **보지 못하는 것:** 화면 모양, 실제 데이터베이스 조회, 다운로드는 테스트에 없습니다. 타입 검사, 빌드, 화면 크기와 쪽 나누기 계산, 유로피아나 자료 변환만 봅니다.

## 급한 수정

바로 고쳐야 하면 `master`에서 브랜치를 만들어 `master`로 PR을 올리고 병합합니다. 그 변경만 바로 배포됩니다. 병합 규칙을 켠 뒤에는 `master` 변경을 `release`로 가져오는 PR이 자동으로 올라옵니다. 그것도 병합해 주세요. 병합해도 배포되지 않습니다.

## 되돌리기

1. **급하면:** [Fly Deploy 기록](https://github.com/su-ram/museum-on-screen/actions/workflows/fly.yml)에서 마지막으로 잘 됐던 실행을 열고 **Re-run all jobs**를 누릅니다. 그때의 코드가 다시 배포됩니다. 30일이 지난 실행은 다시 돌릴 수 없습니다.
2. **그다음 꼭:** 문제가 된 배포 PR에서 **Revert**를 눌러 만든 PR을 `master`에 병합합니다. 하지 않으면 다음 배포 때 문제가 다시 올라갑니다.

되돌린 변경을 나중에 다시 내보내려면, 되돌린 PR을 한 번 더 Revert해서 `release`에 넣습니다. 데이터베이스는 이 방법으로 돌아가지 않습니다.
