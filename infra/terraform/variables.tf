variable "instance_type" {
  description = "EC2 인스턴스 종류"
  type        = string
  default     = "t4g.small"

  validation {
    condition     = contains(["t4g.small", "t4g.medium"], var.instance_type)
    error_message = "instance_type 은 t4g.small 또는 t4g.medium 만 쓸 수 있어요."
  }
}

variable "availability_zone" {
  description = "서브넷과 서버를 둘 가용 영역"
  type        = string
  default     = "ap-northeast-2a"
}
