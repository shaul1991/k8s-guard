# k8s-guard

[English](README.md) · **한국어**

외부 런타임 의존성 없이 **Kubernetes YAML, Dockerfile, Terraform**의 장애·보안·AWS 과금 함정을 사전 점검하는 CLI, 로컬 stdio MCP 서버, 웹 체크리스트입니다. AI가 생성한 인프라 설정을 배포하기 전에 10초 만에 검증하고 AI 수정 프롬프트를 생성합니다.

> **지금 쿠버네티스가 정말 필요한 단계일까?** 전환 전 [쿠버네티스 전환 판단 기준 (객관적 6대 지표 프레임워크)](docs/K8S_READINESS_FRAMEWORK.ko.md)를 먼저 확인해 보세요.

## 주요 점검 항목
- **쿠버네티스 안정성·고가용성·무중단**: `resources.requests/limits` 누락(OOM 및 HPA 미작동), `readinessProbe`/`livenessProbe` 누락, `replicas: 1` 단일 구성, `Recreate` 전략 다운타임, 노드 분산(`topologySpreadConstraints`/`podAntiAffinity`) 누락, `PodDisruptionBudget(PDB)` 미정의, Graceful Shutdown(`terminationGracePeriodSeconds`/`preStop`) 미명시, `:latest` 태그, `Service` selector와 `Deployment` 라벨 불일치, HPA `maxReplicas` 확장 시 DB 커넥션 풀 상한 경고
- **보안**: `privileged: true`, `runAsNonRoot: true` 미설정, `allowPrivilegeEscalation: false` 미설정, `ConfigMap`/컨테이너 `env`/`Dockerfile` 평문 시크릿 노출, 민감 포트(22·3306·5432·6379) `0.0.0.0/0` 개방
- **AWS 비용 함정 (Terraform)**: `aws_eks_cluster`($0.10/시간, 프리티어 없음) 및 `aws_nat_gateway`(월 ~$32~33 + 데이터 요금, 프리티어 없음) 사전 경고

## 빠른 시작 (Node.js 18+, 외부 의존성 0개)

```sh
# 파일 또는 디렉터리 감사 (정적 진단)
npx --yes --package=github:shaul1991/k8s-guard k8s-guard ./k8s/ --lang ko

# 실행 중인 Docker · Kubernetes 클러스터 동적 진단 (doctor)
npx --yes --package=github:shaul1991/k8s-guard k8s-guard doctor --lang ko

# 쿠버네티스 전환 필요도 자가진단 (assess)
npx --yes --package=github:shaul1991/k8s-guard k8s-guard assess --file docker-compose.yml --hosts 2 --ops-hours 2 --lang ko

# CI 게이트용 JSON 출력 (FAIL 발생 시 종료 코드 1)
npx --yes --package=github:shaul1991/k8s-guard k8s-guard ./deploy.yaml --json --lang ko

# 로컬 stdio MCP 서버 실행 (Claude Desktop, Cursor, Codex)
npx --yes --package=github:shaul1991/k8s-guard k8s-guard mcp
```

## 라이선스
MIT
