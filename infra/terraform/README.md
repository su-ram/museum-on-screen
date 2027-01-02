# 서버 인프라 (Terraform)

서울 리전(`ap-northeast-2`)에 서버 한 대를 코드로 만들어요. 운영 중인 사이트와는 관계가 없어요.

## 만들어지는 것

| 자원 | 이유 |
| --- | --- |
| VPC, 퍼블릭 서브넷, 인터넷 게이트웨이, 라우팅 표 | 서버가 놓일 네트워크 |
| 보안 그룹 | 들어오는 규칙 없음, 나가는 규칙은 TCP 443 하나 |
| EC2 `t4g.small` (Amazon Linux 2023 arm64) | 서버 본체. 크레딧 `standard`, gp3 20GB 암호화, IMDSv2 |
| IAM 역할 + 인스턴스 프로필 | `AmazonSSMManagedInstanceCore`만 붙여 SSM으로 접속 |
| Elastic IP | 고정 IP |
| S3 버킷 (`bootstrap/`) | 상태 파일 보관. 버전 관리, 암호화, 공개 차단 |

## 검사 (AWS 권한 필요 없음)

```bash
cd infra/terraform
terraform fmt -check -recursive
terraform init -backend=false && terraform validate && terraform test
cd bootstrap
terraform init -backend=false && terraform validate && terraform test
```

## 처음 만들기

```bash
aws sts get-caller-identity   # 로그인 확인

cd infra/terraform/bootstrap
terraform init
terraform plan
terraform apply
terraform output -raw bucket  # 본체에서 쓸 버킷 이름

cd ..
terraform init -backend-config="bucket=<위에서 나온 버킷 이름>"
terraform plan -out=server.tfplan
# 사람이 만들어질 자원 목록을 확인한 뒤에만 다음으로 간다
terraform apply server.tfplan
```

## 확인

1. `terraform output -raw ssm_command` 로 나온 명령으로 접속해요.
2. 서버를 다시 시작(`aws ec2 reboot-instances --region ap-northeast-2 --instance-ids <id>`)한 뒤 다시 접속해요.
3. `terraform plan` 이 "No changes"인지 봐요.

## 지우기

```bash
cd infra/terraform
terraform destroy
```

본체만 지워지고 상태 버킷(`bootstrap/`)은 남아요. DB를 올린 뒤에는 디스크까지 같이 지워지니, 먼저 백업하고 삭제 방지(`disable_api_termination`, `prevent_destroy`)를 켜세요.

## 인증

AWS 키를 만들거나 파일에 두지 않고, 짧게 유지되는 로그인(SSO 등)만 써요.
