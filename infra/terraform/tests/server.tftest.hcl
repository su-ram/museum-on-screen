mock_provider "aws" {}

run "server_settings" {
  command = plan

  assert {
    condition     = aws_instance.server.instance_type == "t4g.small"
    error_message = "instance_type 은 t4g.small 이어야 해요."
  }

  assert {
    condition     = aws_instance.server.credit_specification[0].cpu_credits == "standard"
    error_message = "cpu_credits 는 standard 여야 해요."
  }

  assert {
    condition = (
      aws_instance.server.root_block_device[0].volume_type == "gp3" &&
      aws_instance.server.root_block_device[0].volume_size == 20 &&
      aws_instance.server.root_block_device[0].encrypted == true
    )
    error_message = "루트 디스크는 암호화된 gp3 20GB 여야 해요."
  }

  assert {
    condition     = aws_instance.server.metadata_options[0].http_tokens == "required"
    error_message = "IMDSv2 를 강제해야 해요."
  }

  assert {
    condition     = aws_instance.server.metadata_options[0].http_put_response_hop_limit == 1
    error_message = "홉 제한은 1 이어야 해요."
  }

  assert {
    condition     = aws_instance.server.key_name == null
    error_message = "키 페어를 쓰면 안 돼요."
  }

  assert {
    condition     = aws_instance.server.user_data == null
    error_message = "user_data 를 쓰면 안 돼요."
  }

  assert {
    condition = (
      aws_vpc_security_group_egress_rule.https.ip_protocol == "tcp" &&
      aws_vpc_security_group_egress_rule.https.from_port == 443 &&
      aws_vpc_security_group_egress_rule.https.to_port == 443
    )
    error_message = "나가는 규칙은 TCP 443 하나여야 해요."
  }

  assert {
    condition     = aws_subnet.public.map_public_ip_on_launch == false
    error_message = "서브넷이 공인 IP 를 자동으로 주면 안 돼요."
  }
}

run "rejects_large_instance" {
  command = plan

  variables {
    instance_type = "t4g.large"
  }

  expect_failures = [var.instance_type]
}
