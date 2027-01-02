mock_provider "aws" {}

run "state_bucket_is_locked_down" {
  command = plan

  assert {
    condition = (
      aws_s3_bucket_public_access_block.tfstate.block_public_acls == true &&
      aws_s3_bucket_public_access_block.tfstate.block_public_policy == true &&
      aws_s3_bucket_public_access_block.tfstate.ignore_public_acls == true &&
      aws_s3_bucket_public_access_block.tfstate.restrict_public_buckets == true
    )
    error_message = "공개 접근 차단 네 가지가 모두 true 여야 해요."
  }

  assert {
    condition     = aws_s3_bucket_versioning.tfstate.versioning_configuration[0].status == "Enabled"
    error_message = "버전 관리가 Enabled 여야 해요."
  }
}
