import { parseYamlDocuments } from "./yaml.mjs";

const HEAVY_IMAGE_RE = /(playwright|puppeteer|chromium|selenium|pytorch|tensorflow|vllm|ollama|ffmpeg|postgres|mysql|mongo|elastic|kafka)/i;

function t(lang, ko, en) {
  return lang === "ko" ? ko : en;
}

/**
 * Inspects a docker-compose.yml text to infer workload count and resource skew hints.
 * @param {string} composeText
 */
export function analyzeDockerCompose(composeText) {
  const docs = parseYamlDocuments(composeText);
  const root = docs[0];
  if (!root || typeof root !== "object" || !root.services || typeof root.services !== "object") {
    return { serviceCount: 0, heavyServices: [], hasGpu: false };
  }
  const entries = Object.entries(root.services);
  const heavyServices = [];
  let hasGpu = false;
  for (const [name, svc] of entries) {
    const img = String(svc?.image || "");
    const deployStr = JSON.stringify(svc?.deploy || {});
    if (HEAVY_IMAGE_RE.test(img) || HEAVY_IMAGE_RE.test(name)) {
      heavyServices.push(name);
    }
    if (/gpu|nvidia/i.test(deployStr) || /cuda|gpu/i.test(img)) {
      hasGpu = true;
    }
  }
  return {
    serviceCount: entries.length,
    heavyServices,
    hasGpu,
  };
}

/**
 * Evaluates whether a service/team should stay on Docker Compose, use Managed Containers, or adopt Kubernetes.
 * @param {{
 *   composeText?: string,
 *   peakRatio?: number,
 *   workloads?: number,
 *   hosts?: number,
 *   resourceSkew?: number,
 *   deploysPerDay?: number,
 *   slo?: number,
 *   opsHoursPerWeek?: number,
 *   multiCloud?: boolean,
 *   aiGpu?: boolean,
 *   advancedRouting?: boolean,
 *   lang?: string
 * }} input
 */
export function assessK8sReadiness(input = {}) {
  const lang = input.lang === "ko" ? "ko" : "en";
  const compose = input.composeText ? analyzeDockerCompose(input.composeText) : null;

  const peakRatio = Number(input.peakRatio ?? 1);
  const workloads = Number(input.workloads ?? (compose?.serviceCount || 1));
  const hosts = Number(input.hosts ?? 1);
  const inferredSkew = compose && compose.heavyServices.length > 0 && compose.serviceCount >= 2 ? 4 : 1;
  const resourceSkew = Number(input.resourceSkew ?? inferredSkew);
  const deploysPerDay = Number(input.deploysPerDay ?? 1);
  const slo = Number(input.slo ?? 99.0);
  const opsHoursPerWeek = Number(input.opsHoursPerWeek ?? 0);
  const multiCloud = Boolean(input.multiCloud);
  const aiGpu = Boolean(input.aiGpu || compose?.hasGpu);
  const advancedRouting = Boolean(input.advancedRouting);

  const criteria = [
    {
      id: "TRAFFIC_BURST",
      label: t(lang, "트래픽 변동폭 (피크 ÷ 평균)", "Traffic Burst Ratio (Peak ÷ Avg)"),
      value: `${peakRatio}x`,
      threshold: "≥ 4x",
      points: peakRatio >= 4 ? 20 : 0,
      maxPoints: 20,
      met: peakRatio >= 4,
      rationale: t(
        lang,
        "EKS 고정 관리비($73/월) 및 시스템 파드 오버헤드(15~20%) 대비 피크가 4배 이상이어야 오토스케일링 절감 효과가 발생합니다.",
        "Autoscaling savings outweigh EKS fixed cost ($73/mo) and system pod overhead (~15–20%) once peak traffic exceeds 4× average."
      ),
    },
    {
      id: "WORKLOAD_COUNT",
      label: t(lang, "독립 워크로드 수", "Independent Workloads"),
      value: String(workloads),
      threshold: "≥ 5",
      points: workloads >= 5 ? 20 : 0,
      maxPoints: 20,
      met: workloads >= 5,
      rationale: t(
        lang,
        "호스트 4대 × 서비스 5종(20개+ 배치 조합)부터는 수동 SSH/Compose 배치·장애 복구 비용이 K8s 운영 비용을 역전합니다.",
        "At 4+ hosts × 5+ workloads (20+ combinations), manual Compose placement and recovery cost exceeds K8s overhead."
      ),
    },
    {
      id: "HOST_COUNT",
      label: t(lang, "운영 호스트 / VM 대수", "Host / VM Count"),
      value: String(hosts),
      threshold: "≥ 4",
      points: hosts >= 4 ? 20 : 0,
      maxPoints: 20,
      met: hosts >= 4,
      rationale: t(
        lang,
        "서버 1~3대는 Compose로 관리 가능하지만 4대 이상부터는 빈자리 배치(Bin-packing)와 노드 장애 시 자동 재배치가 필요합니다.",
        "1–3 VMs are manageable with Compose, while 4+ hosts benefit from automated bin-packing and failover rescheduling."
      ),
    },
    {
      id: "RESOURCE_SKEW",
      label: t(lang, "리소스 이질성 (최대 ÷ 최소 RAM)", "Resource Skew (Max ÷ Min RAM)"),
      value: `${resourceSkew}x`,
      threshold: "≥ 4x",
      points: resourceSkew >= 4 ? 20 : 0,
      maxPoints: 20,
      met: resourceSkew >= 4,
      rationale: t(
        lang,
        "가벼운 API(256MB)와 무거운 브라우저/AI 워커(2GB+)를 한 서버에 섞으면 메모리 스파이크 시 OOM 연쇄 장애 위험이 큽니다.",
        "Co-locating 256MB APIs with 2GB+ workers risks OS OOM-killer killing APIs during spikes."
      ),
    },
    {
      id: "DEPLOY_AND_SLO",
      label: t(lang, "배포 빈도 & 가용성(SLO)", "Deploy Velocity & SLO"),
      value: `${deploysPerDay}/day · ${slo}%`,
      threshold: "≥ 3/day & ≥ 99.9%",
      points: deploysPerDay >= 3 && slo >= 99.9 ? 20 : 0,
      maxPoints: 20,
      met: deploysPerDay >= 3 && slo >= 99.9,
      rationale: t(
        lang,
        "99.9% SLO는 월 허용 다운타임이 43.8분뿐이므로 일 3회+ 배포 시 자동 Readiness·Rolling Update가 필수입니다.",
        "99.9% SLO permits only 43.8 min/month downtime, requiring automated readiness probes and rolling updates at 3+ deploys/day."
      ),
    },
    {
      id: "MULTI_CLOUD",
      label: t(lang, "멀티클라우드 · 온프레미스 이식성", "Multi-Cloud / On-Prem Portability"),
      value: multiCloud ? "Yes" : "No",
      threshold: "Bonus",
      points: multiCloud ? 15 : 0,
      maxPoints: 15,
      met: multiCloud,
      rationale: t(
        lang,
        "특정 클라우드(ECS/Cloud Run) 종속을 피하고 고객사 온프레미스·하이브리드에 동일 매니페스트로 배포할 때 K8s가 유리합니다.",
        "Kubernetes prevents vendor lock-in when identical workloads must run across clouds or customer on-prem environments."
      ),
    },
    {
      id: "AI_GPU",
      label: t(lang, "AI / GPU 추론 워크로드", "AI / GPU Inference Workloads"),
      value: aiGpu ? "Yes" : "No",
      threshold: "Bonus",
      points: aiGpu ? 15 : 0,
      maxPoints: 15,
      met: aiGpu,
      rationale: t(
        lang,
        "CNCF 설문 기준 조직의 66%가 생성형 AI 추론·에이전트 확장 및 GPU 자원 공유를 위해 K8s를 채택합니다.",
        "CNCF surveys report 66% of organizations use Kubernetes to scale generative AI inference and share GPU resources."
      ),
    },
    {
      id: "ADVANCED_ROUTING",
      label: t(lang, "고급 트래픽 제어 · GitOps 표준화", "Canary / Service Mesh / GitOps"),
      value: advancedRouting ? "Yes" : "No",
      threshold: "Bonus",
      points: advancedRouting ? 10 : 0,
      maxPoints: 10,
      met: advancedRouting,
      rationale: t(
        lang,
        "다수 팀이 Namespace 쿼터, Canary/Blue-Green, ArgoCD 기반 GitOps를 표준화해야 할 때 플랫폼 효과가 큽니다.",
        "Namespace quotas, progressive rollouts, and GitOps (ArgoCD/Flux) shine when multiple teams deploy independently."
      ),
    },
  ];

  const score = Math.min(100, criteria.reduce((sum, c) => sum + c.points, 0));
  const opsGateMet = opsHoursPerWeek >= 4;

  let recommendation;
  let summary;
  if (score < 40) {
    recommendation = "DOCKER_COMPOSE";
    summary = t(
      lang,
      "단일 서버(Docker Compose) + Cloudflare(CDN) + 관리형 DB(RDS) 유지 권장 — 현재 단계에서는 K8s 고정비와 YAML 복잡도가 과합니다.",
      "Stay on Single Host (Docker Compose) + CDN + Managed DB — Kubernetes fixed cost and complexity outweigh benefits at this stage."
    );
  } else if (score < 65 || !opsGateMet) {
    recommendation = "MANAGED_CONTAINERS";
    summary = !opsGateMet && score >= 65
      ? t(
          lang,
          "확장 필요성은 높지만 운영 여력(주 4시간 미만)이 부족합니다. K8s 직접 운영 대신 AWS ECS Fargate / Cloud Run을 권장합니다.",
          "Scaling needs are high, but Ops capacity (< 4h/wk) is insufficient. Use AWS ECS Fargate or Cloud Run instead of self-managed K8s."
        )
      : t(
          lang,
          "중간 단계인 관리형 컨테이너(AWS ECS Fargate / Cloud Run / EC2 ASG + ALB) 권장 — 클러스터 관리 없이 오토스케일링을 확보할 수 있습니다.",
          "Move to Managed Containers (AWS ECS Fargate / Cloud Run / EC2 ASG + ALB) for autoscaling without Kubernetes cluster maintenance."
        );
  } else {
    recommendation = "KUBERNETES";
    summary = t(
      lang,
      "Kubernetes (EKS / GKE / k3s) 전환 적기입니다. k8s-guard CI 게이트와 함께 무중단·오토스케일링 표준을 적용하세요.",
      "Ready for Kubernetes (EKS / GKE / k3s). Pair migration with k8s-guard in CI to enforce reliability and cost guardrails."
    );
  }

  return {
    score,
    opsGate: { met: opsGateMet, opsHoursPerWeek, requiredHoursPerWeek: 4 },
    recommendation,
    summary,
    composeAnalysis: compose,
    criteria,
  };
}
