resource "aws_vpc" "main" {
  cidr_block           = "10.0.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = { Name = "museum-on-screen" }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id

  tags = { Name = "museum-on-screen" }
}

resource "aws_subnet" "public" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.1.0/24"
  availability_zone = var.availability_zone

  # 공인 IP 는 Elastic IP 로만 붙인다
  map_public_ip_on_launch = false

  tags = { Name = "museum-on-screen-public" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }

  tags = { Name = "museum-on-screen-public" }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

# 들어오는 규칙은 만들지 않는다. 443 은 CDN(#58)을 붙일 때 CloudFront 에만 연다
resource "aws_security_group" "server" {
  name        = "museum-on-screen-server"
  description = "museum-on-screen server (no inbound)"
  vpc_id      = aws_vpc.main.id

  tags = { Name = "museum-on-screen-server" }
}

# VPC 의 DNS 와 시각 서버는 보안 그룹을 거치지 않아 443 하나면 된다
resource "aws_vpc_security_group_egress_rule" "https" {
  security_group_id = aws_security_group.server.id
  description       = "HTTPS out"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}
