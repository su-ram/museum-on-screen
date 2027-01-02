output "instance_id" {
  value = aws_instance.server.id
}

output "public_ip" {
  value = aws_eip.server.public_ip
}

output "ssm_command" {
  description = "SSM 으로 서버에 접속하는 명령"
  value       = "aws ssm start-session --region ap-northeast-2 --target ${aws_instance.server.id}"
}
