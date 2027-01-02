data "aws_ssm_parameter" "al2023_arm64" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

resource "aws_instance" "server" {
  ami                    = data.aws_ssm_parameter.al2023_arm64.insecure_value
  instance_type          = var.instance_type
  availability_zone      = var.availability_zone
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.server.id]
  iam_instance_profile   = aws_iam_instance_profile.server.name
  monitoring             = false

  # 기본값 unlimited 는 추가 요금이 붙을 수 있다
  credit_specification {
    cpu_credits = "standard"
  }

  root_block_device {
    volume_type = "gp3"
    volume_size = 20
    encrypted   = true
  }

  # k3s 를 설치하는 #91 에서 홉 제한을 2로 올린다
  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  tags = { Name = "museum-on-screen" }

  lifecycle {
    # 새 AMI 가 나와도 서버가 저절로 바뀌지 않게 한다
    ignore_changes = [ami]
  }
}

resource "aws_eip" "server" {
  domain   = "vpc"
  instance = aws_instance.server.id

  # 인터넷 게이트웨이가 먼저 있어야 연결된다
  depends_on = [aws_internet_gateway.main]

  tags = { Name = "museum-on-screen" }
}
