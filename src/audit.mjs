import { parseYamlDocuments } from "./yaml.mjs";

const SECRET_KEY_RE = /(password|passwd|secret|token|api[_-]?key|private[_-]?key|access[_-]?key|jwt[_-]?secret)/i;

function t(lang, ko, en) {
  return lang === "ko" ? ko : en;
}

function isPlaceholder(val) {
  if (typeof val !== "string") return false;
  const s = val.trim();
  return s === "" || /^\$\{.+\}$/.test(s) || /^<.+>$/.test(s) || s.startsWith("replace-");
}

function labelsMatch(selector, labels) {
  if (!selector || typeof selector !== "object" || !labels || typeof labels !== "object") return false;
  const entries = Object.entries(selector);
  if (entries.length === 0) return false;
  return entries.every(([k, v]) => String(labels[k]) === String(v));
}

function extractContainers(doc) {
  const kind = doc?.kind;
  if (kind === "Pod") {
    return {
      podSpec: doc.spec || {},
      containers: Array.isArray(doc.spec?.containers) ? doc.spec.containers : [],
      labels: doc.metadata?.labels || {},
      replicas: 1,
    };
  }
  if (["Deployment", "StatefulSet", "DaemonSet", "Job", "ReplicaSet"].includes(kind)) {
    const tpl = doc.spec?.template || {};
    return {
      podSpec: tpl.spec || {},
      containers: Array.isArray(tpl.spec?.containers) ? tpl.spec.containers : [],
      labels: tpl.metadata?.labels || {},
      replicas: typeof doc.spec?.replicas === "number" ? doc.spec.replicas : 1,
    };
  }
  return null;
}

/**
 * Audits Kubernetes YAML manifests against P0 reliability, security, and cost rules.
 * @param {string} text
 * @param {{ lang?: string }} [options]
 */
export function auditK8sManifests(text, options = {}) {
  const lang = options.lang === "ko" ? "ko" : "en";
  const docs = parseYamlDocuments(text).filter((d) => d && typeof d === "object" && d.kind);
  const findings = [];
  const workloadLabels = [];
  const pdbSelectors = [];

  for (const doc of docs) {
    if (doc.kind === "PodDisruptionBudget" && doc.spec?.selector?.matchLabels) {
      pdbSelectors.push(doc.spec.selector.matchLabels);
    }
  }

  const add = (severity, ruleId, target, title, detail, fixHint) => {
    findings.push({ severity, ruleId, target, title, detail, fixHint });
  };

  if (docs.length === 0) {
    add(
      "WARN",
      "K8S_NO_MANIFEST",
      "manifest",
      t(lang, "유효한 Kubernetes 리소스(kind)를 찾지 못함", "No valid Kubernetes resource (kind) detected"),
      t(lang, "kind 및 metadata 필드가 포함된 YAML인지 확인하세요.", "Ensure the input contains Kubernetes YAML with kind and metadata."),
      t(lang, "kind: Deployment 또는 Service 형식으로 입력하세요.", "Provide valid YAML with kind: Deployment, Service, etc.")
    );
    return finalizeReport("kubernetes", findings, lang);
  }

  for (const doc of docs) {
    const kind = String(doc.kind);
    const name = doc.metadata?.name || "unnamed";
    const target = `${kind}/${name}`;

    if (kind === "ConfigMap" && doc.data && typeof doc.data === "object") {
      for (const [k, v] of Object.entries(doc.data)) {
        if (SECRET_KEY_RE.test(k) && typeof v === "string" && !isPlaceholder(v)) {
          add(
            "FAIL",
            "K8S_PLAINTEXT_SECRET",
            `${target} (data.${k})`,
            t(lang, "ConfigMap에 민감 정보 평문 노출", "Plaintext secret in ConfigMap"),
            t(lang, `'${k}' 키가 암호화되지 않는 ConfigMap에 들어 있습니다.`, `Key '${k}' is stored in a non-secret ConfigMap.`),
            t(lang, "Secret 리소스 또는 External Secrets로 분리하고 secretKeyRef로 참조하세요.", "Move sensitive values to a Secret or External Secrets and reference via secretKeyRef.")
          );
        }
      }
    }

    if (kind === "HorizontalPodAutoscaler") {
      const maxRep = Number(doc.spec?.maxReplicas || 0);
      if (maxRep >= 5) {
        add(
          "INFO",
          "K8S_HPA_DB_POOL",
          target,
          t(lang, `HPA 최대 확장(${maxRep}개) 시 DB 커넥션 풀 상한 확인 필요`, `Verify DB connection pool ceiling for HPA maxReplicas=${maxRep}`),
          t(
            lang,
            `트래픽 폭증 시 Pod가 ${maxRep}개까지 늘어나면 DB max_connections를 초과할 수 있습니다.`,
            `Scaling to ${maxRep} pods can exhaust database max_connections.`
          ),
          t(
            lang,
            "maxReplicas × Pod당 풀 크기 ≤ DB max_connections의 80%가 되도록 제한하거나 RDS Proxy/PgBouncer를 사용하세요.",
            "Ensure maxReplicas × pool_size ≤ 80% of DB max_connections, or use RDS Proxy / PgBouncer."
          )
        );
      }
    }

    const workload = extractContainers(doc);
    if (!workload) continue;
    workloadLabels.push({ target, labels: workload.labels });

    if (kind === "Deployment" && workload.replicas < 2) {
      add(
        "WARN",
        "K8S_SINGLE_REPLICA",
        target,
        t(lang, `단일 Pod 구성 (replicas: ${workload.replicas})`, `Single replica configuration (replicas: ${workload.replicas})`),
        t(lang, "배포·노드 장애 시 서비스가 즉시 중단됩니다.", "Deployments or node restarts will cause downtime with a single replica."),
        t(lang, "운영 워크로드는 replicas를 2 이상으로 설정하세요.", "Set spec.replicas to at least 2 for production workloads.")
      );
    }

    if (kind === "Deployment" && doc.spec?.strategy?.type === "Recreate") {
      add(
        "WARN",
        "K8S_RECREATE_STRATEGY",
        target,
        t(lang, "Recreate 배포 전략 사용 (배포 중 다운타임 발생)", "Recreate deployment strategy causes downtime"),
        t(lang, "Recreate 전략은 기존 Pod를 모두 종료한 뒤 새 Pod를 띄우므로 배포 중 서비스가 중단됩니다.", "Recreate terminates all existing pods before creating new ones."),
        t(lang, "무중단 배포를 위해 RollingUpdate 전략을 사용하세요.", "Use RollingUpdate strategy for zero-downtime deployments.")
      );
    }

    if (kind === "Deployment" && workload.replicas >= 2) {
      const hasSpread =
        (Array.isArray(workload.podSpec?.topologySpreadConstraints) && workload.podSpec.topologySpreadConstraints.length > 0) ||
        Boolean(workload.podSpec?.affinity?.podAntiAffinity);
      if (!hasSpread) {
        add(
          "WARN",
          "K8S_SINGLE_NODE_RISK",
          target,
          t(lang, "노드 분산 설정(topologySpreadConstraints/podAntiAffinity) 누락", "Missing node spread (topologySpreadConstraints/podAntiAffinity)"),
          t(lang, "replicas가 2 이상이어도 같은 노드에 몰리면 노드 1대 장애 시 서비스가 함께 중단될 수 있습니다.", "Multiple replicas may schedule onto a single node, creating a single point of failure."),
          t(lang, "topologySpreadConstraints 또는 podAntiAffinity로 노드 분산을 설정하세요.", "Add topologySpreadConstraints or podAntiAffinity to spread pods across nodes.")
        );
      }

      if (pdbSelectors.length > 0 && !pdbSelectors.some((sel) => labelsMatch(sel, workload.labels))) {
        add(
          "INFO",
          "K8S_MISSING_PDB",
          target,
          t(lang, "워크로드와 일치하는 PodDisruptionBudget(PDB) 없음", "No matching PodDisruptionBudget (PDB) for multi-replica Deployment"),
          t(lang, "노드 점검·축소 시 최소 가용 Pod 수를 보장하려면 PDB가 필요합니다.", "A PDB protects minimum available pods during node drains or upgrades."),
          t(lang, "minAvailable 또는 maxUnavailable을 지정한 PodDisruptionBudget을 연결하세요.", "Add a PodDisruptionBudget matching this Deployment's labels.")
        );
      } else if (pdbSelectors.length === 0) {
        add(
          "INFO",
          "K8S_MISSING_PDB",
          target,
          t(lang, "PodDisruptionBudget(PDB) 미정의", "No PodDisruptionBudget (PDB) defined"),
          t(lang, "노드 점검·축소 시 최소 가용 Pod 수를 보장하려면 PDB가 필요합니다.", "A PDB protects minimum available pods during node drains or upgrades."),
          t(lang, "minAvailable: 1 이상의 PodDisruptionBudget을 추가하세요.", "Add a PodDisruptionBudget (e.g., minAvailable: 1) for high availability.")
        );
      }
    }

    if (["Deployment", "StatefulSet"].includes(kind)) {
      const grace = workload.podSpec?.terminationGracePeriodSeconds;
      const hasPreStop = workload.containers.some((c) => Boolean(c?.lifecycle?.preStop));
      if (grace === undefined && !hasPreStop) {
        add(
          "INFO",
          "K8S_GRACEFUL_SHUTDOWN",
          target,
          t(lang, "Graceful Shutdown 설정(terminationGracePeriodSeconds/preStop) 미명시", "Explicit Graceful Shutdown (terminationGracePeriodSeconds/preStop) not set"),
          t(lang, "배포·스케일인 시 처리 중인 HTTP 요청이나 DB 트랜잭션이 끊기지 않게 유예 시간과 preStop 훅을 두는 것이 안전합니다.", "Explicit preStop sleep and terminationGracePeriodSeconds prevent dropped in-flight requests during scale-in."),
          t(lang, "terminationGracePeriodSeconds(예: 30) 및 lifecycle.preStop 훅을 설정하세요.", "Configure terminationGracePeriodSeconds (e.g., 30) and a lifecycle.preStop hook.")
        );
      }
    }

    const podRunAsNonRoot = workload.podSpec?.securityContext?.runAsNonRoot === true;

    for (const c of workload.containers) {
      const cName = c?.name || "container";
      const cTarget = `${target} (${cName})`;

      // 1. Resources (requests & limits)
      const req = c?.resources?.requests;
      const lim = c?.resources?.limits;
      if (!req?.cpu || !req?.memory || !lim?.cpu || !lim?.memory) {
        add(
          "FAIL",
          "K8S_MISSING_RESOURCES",
          cTarget,
          t(lang, "CPU/메모리 requests 또는 limits 누락", "Missing CPU/memory requests or limits"),
          t(
            lang,
            "리소스 상한이 없으면 메모리 누수 시 노드 전체가 OOM으로 다운될 수 있고, CPU requests가 없으면 HPA가 동작하지 않습니다.",
            "Without limits, a memory leak can OOM-kill the node; without CPU requests, HPA cannot scale."
          ),
          t(lang, "resources.requests 및 resources.limits에 cpu·memory를 명시하세요.", "Define cpu and memory under both resources.requests and resources.limits.")
        );
      } else {
        add(
          "PASS",
          "K8S_RESOURCES_SET",
          cTarget,
          t(lang, "CPU/메모리 requests·limits 설정됨", "CPU/memory requests and limits configured"),
          `requests(${req.cpu}/${req.memory}), limits(${lim.cpu}/${lim.memory})`,
          ""
        );
      }

      // 2. Readiness Probe
      if (!c?.readinessProbe) {
        add(
          "FAIL",
          "K8S_MISSING_READINESS",
          cTarget,
          t(lang, "readinessProbe 누락", "Missing readinessProbe"),
          t(
            lang,
            "앱이 DB 연결 등 준비를 마치기 전에 Service가 트래픽을 보내 502/504 에러가 발생할 수 있습니다.",
            "Traffic may be routed before the app is ready, causing 502/504 errors during rollouts."
          ),
          t(lang, "readinessProbe (httpGet /health/ready 등)를 추가하세요.", "Add a readinessProbe (e.g., httpGet on /health/ready).")
        );
      } else {
        add("PASS", "K8S_READINESS_SET", cTarget, t(lang, "readinessProbe 설정됨", "readinessProbe configured"), "", "");
      }

      // 3. Liveness Probe
      if (!c?.livenessProbe) {
        add(
          "WARN",
          "K8S_MISSING_LIVENESS",
          cTarget,
          t(lang, "livenessProbe 누락", "Missing livenessProbe"),
          t(lang, "프로세스가 데드락 등으로 멈춰도 자동 재시작되지 않습니다.", "Hung processes will not be automatically restarted."),
          t(lang, "livenessProbe (httpGet /health/live 등)를 추가하세요.", "Add a livenessProbe (e.g., httpGet on /health/live).")
        );
      }

      // 4. Image tag :latest or untagged
      const img = String(c?.image || "");
      if (img && (!img.includes(":") || img.endsWith(":latest"))) {
        add(
          "WARN",
          "K8S_LATEST_TAG",
          cTarget,
          t(lang, `고정되지 않은 이미지 태그 사용 (${img})`, `Unpinned container image tag (${img})`),
          t(lang, ":latest 태그는 오토스케일링·재시작 시점에 서로 다른 버전이 뜰 수 있어 롤백이 어렵습니다.", "Using :latest or untagged images breaks deterministic rollbacks."),
          t(lang, "명시적 버전 태그(예: v1.2.0)나 이미지 다이제스트를 사용하세요.", "Pin an explicit version tag (e.g., v1.2.0) or image digest.")
        );
      }

      // 5. SecurityContext (privileged / runAsNonRoot / allowPrivilegeEscalation)
      if (c?.securityContext?.privileged === true) {
        add(
          "FAIL",
          "K8S_PRIVILEGED_CONTAINER",
          cTarget,
          t(lang, "privileged: true 권한 실행", "Container running in privileged mode"),
          t(lang, "호스트 노드의 루트 권한에 접근할 수 있어 치명적 보안 위험이 있습니다.", "Privileged containers can access host kernel/devices."),
          t(lang, "securityContext.privileged를 false로 바꾸거나 제거하세요.", "Remove privileged: true or set it to false.")
        );
      } else {
        if (!podRunAsNonRoot && c?.securityContext?.runAsNonRoot !== true) {
          add(
            "WARN",
            "K8S_RUN_AS_ROOT",
            cTarget,
            t(lang, "runAsNonRoot: true 미설정", "runAsNonRoot: true not enforced"),
            t(lang, "기본적으로 컨테이너가 root로 실행될 수 있습니다.", "Containers may run as root by default."),
            t(lang, "securityContext.runAsNonRoot: true를 설정하세요.", "Set securityContext.runAsNonRoot: true.")
          );
        }
        if (c?.securityContext?.allowPrivilegeEscalation !== false) {
          add(
            "WARN",
            "K8S_PRIVILEGE_ESCALATION",
            cTarget,
            t(lang, "allowPrivilegeEscalation: false 미설정", "allowPrivilegeEscalation: false not set"),
            t(lang, "자식 프로세스가 부모보다 높은 권한을 획득하는 것을 차단해야 합니다.", "Container processes may gain more privileges than their parent process."),
            t(lang, "securityContext.allowPrivilegeEscalation: false를 설정하세요.", "Set securityContext.allowPrivilegeEscalation: false.")
          );
        }
      }

      // 6. Plaintext secret in env
      if (Array.isArray(c?.env)) {
        for (const envItem of c.env) {
          const envName = String(envItem?.name || "");
          const hasPlainValue = typeof envItem?.value === "string" && !isPlaceholder(envItem.value);
          if (SECRET_KEY_RE.test(envName) && hasPlainValue && !envItem?.valueFrom) {
            add(
              "FAIL",
              "K8S_PLAINTEXT_SECRET",
              `${cTarget} (env.${envName})`,
              t(lang, `환경변수 '${envName}' 평문 시크릿 노출`, `Plaintext secret in env '${envName}'`),
              t(lang, "비밀번호·토큰을 YAML에 평문으로 넣으면 Git에 유출됩니다.", "Hardcoding secrets in YAML exposes credentials in Git."),
              t(lang, "value 대신 valueFrom.secretKeyRef를 사용하세요.", "Use valueFrom.secretKeyRef instead of plaintext value.")
            );
          }
        }
      }
    }
  }

  // 7. Service selector vs Workload labels check
  if (workloadLabels.length > 0) {
    for (const doc of docs) {
      if (doc.kind !== "Service") continue;
      const svcTarget = `Service/${doc.metadata?.name || "unnamed"}`;
      const selector = doc.spec?.selector;
      if (!selector || Object.keys(selector).length === 0) continue;
      const matched = workloadLabels.some((w) => labelsMatch(selector, w.labels));
      if (!matched) {
        add(
          "FAIL",
          "K8S_SERVICE_SELECTOR_MISMATCH",
          svcTarget,
          t(lang, "Service selector와 일치하는 Pod 라벨이 없음", "Service selector matches no workload Pod labels"),
          t(
            lang,
            `Service selector(${JSON.stringify(selector)})가 같은 매니페스트 내 Deployment/Pod 라벨과 맞지 않아 트래픽이 전달되지 않습니다.`,
            `Service selector (${JSON.stringify(selector)}) does not match any Pod template labels in this manifest.`
          ),
          t(lang, "Service spec.selector와 Deployment spec.template.metadata.labels를 일치시키세요.", "Align Service spec.selector with Deployment spec.template.metadata.labels.")
        );
      } else {
        add("PASS", "K8S_SERVICE_SELECTOR_MATCH", svcTarget, t(lang, "Service selector가 워크로드 라벨과 일치함", "Service selector matches workload labels"), "", "");
      }
    }
  }

  return finalizeReport("kubernetes", findings, lang);
}

/**
 * Audits a Dockerfile for root execution, unpinned base image, plaintext secrets, and healthcheck.
 * @param {string} text
 * @param {{ lang?: string }} [options]
 */
export function auditDockerfile(text, options = {}) {
  const lang = options.lang === "ko" ? "ko" : "en";
  const findings = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

  const add = (severity, ruleId, target, title, detail, fixHint) => {
    findings.push({ severity, ruleId, target, title, detail, fixHint });
  };

  const fromLines = lines.filter((l) => /^FROM\s+/i.test(l));
  for (const fl of fromLines) {
    const imageRef = fl.replace(/^FROM\s+/i, "").split(/\s+/)[0];
    if (!imageRef.includes(":") || imageRef.endsWith(":latest")) {
      add(
        "WARN",
        "DOCKER_LATEST_BASE",
        imageRef,
        t(lang, `고정되지 않은 베이스 이미지 태그 (${imageRef})`, `Unpinned base image tag (${imageRef})`),
        t(lang, "빌드 시점마다 다른 베이스 이미지가 내려받아질 수 있습니다.", "Builds may pull different base image versions over time."),
        t(lang, "명시적 버전 태그(예: node:20-alpine)를 고정하세요.", "Pin an explicit version tag (e.g., node:20-alpine).")
      );
    }
  }

  const userLines = lines.filter((l) => /^USER\s+/i.test(l));
  const lastUser = userLines.length > 0 ? userLines[userLines.length - 1].replace(/^USER\s+/i, "").trim() : "";
  if (!lastUser || lastUser === "root" || lastUser === "0") {
    add(
      "FAIL",
      "DOCKER_ROOT_USER",
      "USER",
      t(lang, "컨테이너가 root 권한으로 실행됨", "Container runs as root"),
      t(lang, "비루트 USER 지시문이 없으면 컨테이너 탈출 시 보안 위험이 커집니다.", "Running as root increases container escape impact."),
      t(lang, "USER node 또는 전용 비루트 계정을 추가하세요.", "Add a non-root USER instruction (e.g., USER node).")
    );
  } else {
    add("PASS", "DOCKER_NON_ROOT", "USER", t(lang, `비루트 사용자(${lastUser}) 실행 설정됨`, `Non-root USER (${lastUser}) configured`), "", "");
  }

  for (const line of lines) {
    if (/^(ENV|ARG)\s+/i.test(line)) {
      const rest = line.replace(/^(ENV|ARG)\s+/i, "");
      const m = rest.match(/^([A-Za-z0-9_]+)\s*[=\s]\s*(.+)$/);
      if (m && SECRET_KEY_RE.test(m[1]) && !isPlaceholder(m[2])) {
        add(
          "FAIL",
          "DOCKER_SECRET_ENV",
          m[1],
          t(lang, `Dockerfile에 평문 시크릿(${m[1]}) 포함`, `Plaintext secret (${m[1]}) in Dockerfile`),
          t(lang, "이미지 레이어에 시크릿이 영구 기록됩니다.", "Secrets in ENV/ARG remain baked into image layers."),
          t(lang, "런타임 환경변수(Secret)로 주입하세요.", "Inject credentials at runtime via Kubernetes Secret or env.")
        );
      }
    }
  }

  if (!lines.some((l) => /^HEALTHCHECK\s+/i.test(l))) {
    add(
      "INFO",
      "DOCKER_NO_HEALTHCHECK",
      "HEALTHCHECK",
      t(lang, "HEALTHCHECK 지시문 없음", "No HEALTHCHECK instruction"),
      t(lang, "Docker 단독/Compose 운영 시 헬스체크가 있으면 비정상 컨테이너를 감지할 수 있습니다.", "Adding HEALTHCHECK improves standalone Docker/Compose monitoring."),
      t(lang, "필요 시 HEALTHCHECK CMD curl -f http://localhost:3000/health || exit 1 등을 추가하세요.", "Consider adding a HEALTHCHECK instruction for standalone Docker.")
    );
  }

  return finalizeReport("dockerfile", findings, lang);
}

/**
 * Audits Terraform (.tf) snippets for AWS cost traps and open security group rules.
 * @param {string} text
 * @param {{ lang?: string }} [options]
 */
export function auditTerraform(text, options = {}) {
  const lang = options.lang === "ko" ? "ko" : "en";
  const findings = [];
  const add = (severity, ruleId, target, title, detail, fixHint) => {
    findings.push({ severity, ruleId, target, title, detail, fixHint });
  };

  if (/resource\s+"aws_eks_cluster"/.test(text)) {
    add(
      "WARN",
      "TF_EKS_COST",
      "aws_eks_cluster",
      t(lang, "AWS EKS Control Plane 고정 과금 주의 ($0.10/시간, 월 ~$73)", "AWS EKS Control Plane has no free tier ($0.10/hr, ~$73/mo)"),
      t(lang, "EKS는 프리티어가 없으며 파드가 0개여도 생성 즉시 과금됩니다.", "EKS bills immediately upon creation even with zero running pods."),
      t(lang, "학습용은 단기 생성 후 destroy하거나, 상시 소규모는 EC2 + k3s를 고려하세요.", "Destroy right after practice sessions, or use k3s on EC2 for low-cost labs.")
    );
  }

  if (/resource\s+"aws_nat_gateway"/.test(text)) {
    add(
      "WARN",
      "TF_NAT_GATEWAY_COST",
      "aws_nat_gateway",
      t(lang, "AWS NAT Gateway 고정 과금 주의 (~$32~33/월/개 + GB당 과금)", "AWS NAT Gateway has no free tier (~$32–33/mo + per-GB fees)"),
      t(lang, "프리티어에 포함되지 않으며 다중 AZ 구성 시 개당 요금이 중복 부과됩니다.", "NAT Gateways incur flat hourly + data charges per AZ."),
      t(lang, "실습 환경에서는 Public Subnet 또는 VPC S3 Gateway Endpoint로 대체하세요.", "Use public subnets or VPC Gateway Endpoints in learning environments.")
    );
  }

  if (/0\.0\.0\.0\/0/.test(text) && /\b(22|3306|5432|6379|27017)\b/.test(text)) {
    add(
      "FAIL",
      "TF_OPEN_SENSITIVE_PORT",
      "security_group",
      t(lang, "민감 포트(SSH/DB/Redis)가 0.0.0.0/0에 전체 개방됨", "Sensitive port (SSH/DB/Redis) exposed to 0.0.0.0/0"),
      t(lang, "전 세계 인터넷에 관리/DB 포트가 노출되어 침해 위험이 높습니다.", "Publicly exposing SSH or database ports invites automated attacks."),
      t(lang, "허용 CIDR을 특정 IP 또는 내부 보안 그룹으로 제한하세요.", "Restrict ingress CIDR to your IP or internal security groups.")
    );
  }

  if (findings.length === 0) {
    add("PASS", "TF_NO_OBVIOUS_TRAP", "terraform", t(lang, "주요 AWS 비용/개방 포트 함정 미발견", "No major AWS cost trap or open sensitive port detected"), "", "");
  }

  return finalizeReport("terraform", findings, lang);
}

/**
 * Auto-detects file type (kubernetes, dockerfile, terraform) and runs the audit.
 * @param {string} text
 * @param {{ filename?: string, lang?: string, type?: string }} [options]
 */
export function auditContent(text, options = {}) {
  const filename = String(options.filename || "").toLowerCase();
  const type = options.type;
  if (type === "dockerfile" || filename.endsWith("dockerfile") || /^\s*FROM\s+\S+/m.test(text)) {
    return auditDockerfile(text, options);
  }
  if (type === "terraform" || filename.endsWith(".tf") || /resource\s+"aws_/.test(text)) {
    return auditTerraform(text, options);
  }
  return auditK8sManifests(text, options);
}

function finalizeReport(kind, findings, lang) {
  const counts = { PASS: 0, WARN: 0, FAIL: 0, INFO: 0 };
  for (const f of findings) counts[f.severity] = (counts[f.severity] || 0) + 1;
  const penalty = counts.FAIL * 20 + counts.WARN * 8;
  const score = Math.max(0, 100 - penalty);
  return {
    kind,
    score,
    counts,
    findings,
    aiPrompt: buildAiFixPrompt(kind, findings, lang),
  };
}

/**
 * Generates a ready-to-paste AI fix prompt from FAIL and WARN findings.
 */
export function buildAiFixPrompt(kind, findings, lang = "en") {
  const issues = findings.filter((f) => f.severity === "FAIL" || f.severity === "WARN");
  if (issues.length === 0) {
    return lang === "ko"
      ? "치명적 FAIL/WARN 이슈가 없습니다. 현재 구성을 유지하되 운영 환경에 맞게 리소스 수치만 미세 조정하세요."
      : "No FAIL/WARN issues found. Keep the current setup and tune resource values for your production load.";
  }
  const lines = issues.map(
    (f, i) => `${i + 1}. [${f.severity}] ${f.target} — ${f.title}\n   Fix: ${f.fixHint || f.detail}`
  );
  if (lang === "ko") {
    return `아래 ${kind} 감사에서 발견된 FAIL/WARN 항목을 모두 해결하도록 기존 설정을 수정해 줘. 기존 서비스 동작은 유지하면서 안전장치만 보완해 줘.\n\n${lines.join("\n")}`;
  }
  return `Update the ${kind} configuration to fix all FAIL/WARN issues listed below while preserving existing behavior:\n\n${lines.join("\n")}`;
}
