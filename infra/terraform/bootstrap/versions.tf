terraform {
  required_version = ">= 1.11, < 2.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

# 상태를 둘 곳을 만드는 폴더라서 이 폴더만 로컬 상태를 쓴다
provider "aws" {
  region = "ap-northeast-2"

  default_tags {
    tags = {
      Project   = "museum-on-screen"
      ManagedBy = "terraform"
    }
  }
}
