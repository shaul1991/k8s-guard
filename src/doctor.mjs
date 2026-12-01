import { spawnSync } from "node:child_process";

const LOCAL_CTX_RE = /^(kind-|k3d-|minikube|docker-desktop|rancher-desktop|colima)/i;

function t(lang, ko, en) {
  return lang === "ko" ? ko : en;
}

function defaultExec(cmd, args) {
  const res = spawnSync(cmd, args, { encoding: "utf8", timeout: 5000 });
  return {
    ok: res.status === 0,
    status: res.status,
    stdout: (res.stdout || "").trim(),
    stderr: (res.stderr || "").trim(),
  };
}

function parseJsonSafe(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Runs dynamic diagnostics against local Docker daemon and active Kubernetes cluster.
 * @param {{ lang?: string, namespace?: string, execFn?: (cmd: string, args: string[]) => { ok: boolean, stdout: string, stderr: string } }} [options]
 */
export function runDoctor(options = {}) {
  const lang = options.lang === "ko" ? "ko" : "en";
  const namespace = options.namespace || "";
  const exec = options.execFn || defaultExec;

  const checks = [];
  const add = (severity, id, target, title, detail, fixHint = "") => {
    checks.push({ severity, id, target, title, detail, fixHint });
  };

  // 1. Runtime & CLI presence
  add("PASS", "RUNTIME_NODE", "node", t(lang, `Node.js ${process.version} 확인됨`, `Node.js ${process.version} available`), process.version);

  const dockerVer = exec("docker", ["--version"]);
  if (dockerVer.ok) {
    const dockerInfo = exec("docker", ["info", "--format", "{{.ServerVersion}}"]);
    if (dockerInfo.ok) {
      add("PASS", "DOCKER_DAEMON", "docker", t(lang, `Docker 데몬 실행 중 (v${dockerInfo.stdout})`, `Docker daemon running (v${dockerInfo.stdout})`), dockerVer.stdout);
      const ps = exec("docker", ["ps", "-a", "--format", "{{.Names}}\t{{.Status}}\t{{.Image}}"]);
      if (ps.ok && ps.stdout) {
        const lines = ps.stdout.split(/\r?\n/).filter(Boolean);
        let runningCount = 0;
        for (const line of lines) {
          const [name, status = "", image = ""] = line.split("\t");
          if (/^Up\b/i.test(status)) runningCount++;
          if (/Restarting|\(unhealthy\)/i.test(status)) {
            add(
              "FAIL",
              "DOCKER_CONTAINER_UNHEALTHY",
              `docker:${name}`,
              t(lang, `컨테이너 이상 상태 (${status})`, `Container unhealthy/restarting (${status})`),
              `image: ${image}`,
              `docker logs --tail 50 ${name}`
            );
          } else if (/^Exited \(([1-9]\d*)\)/i.test(status)) {
            add(
              "WARN",
              "DOCKER_CONTAINER_EXITED",
              `docker:${name}`,
              t(lang, `비정상 종료된 컨테이너 (${status})`, `Container exited with error (${status})`),
              `image: ${image}`,
              `docker logs --tail 50 ${name}`
            );
          }
        }
        add("INFO", "DOCKER_CONTAINERS_SUMMARY", "docker", t(lang, `실행 중인 Docker 컨테이너 ${runningCount}개 (전체 ${lines.length}개)`, `${runningCount} running Docker containers (${lines.length} total)`), "");
      }
    } else {
      add(
        "WARN",
        "DOCKER_DAEMON_STOPPED",
        "docker",
        t(lang, "Docker CLI는 있으나 데몬이 실행 중이 아님", "Docker CLI installed but daemon is not running"),
        dockerInfo.stderr || "",
        t(lang, "Docker Desktop 또는 OrbStack을 실행하세요.", "Start Docker Desktop or OrbStack.")
      );
    }
  } else {
    add("INFO", "DOCKER_MISSING", "docker", t(lang, "Docker CLI 미설치", "Docker CLI not found"), "");
  }

  // 2. Kubernetes context & live cluster checks
  const kVer = exec("kubectl", ["version", "--client", "-o", "json"]);
  if (!kVer.ok) {
    add(
      "INFO",
      "KUBECTL_MISSING",
      "kubectl",
      t(lang, "kubectl 미설치 (클러스터 동적 진단 건너뜀)", "kubectl not installed (skipping live cluster checks)"),
      "",
      t(lang, "로컬 클러스터 실습 시 kubectl과 kind/k3d를 설치하세요.", "Install kubectl and kind/k3d for local cluster diagnostics.")
    );
    return finalizeDoctor(checks, null, lang);
  }

  const ctxRes = exec("kubectl", ["config", "current-context"]);
  if (!ctxRes.ok || !ctxRes.stdout) {
    add(
      "WARN",
      "KUBE_NO_CONTEXT",
      "kubectl",
      t(lang, "현재 선택된 Kubernetes 컨텍스트가 없음", "No active Kubernetes context configured"),
      ctxRes.stderr || "",
      t(lang, "kubectl config get-contexts 또는 kind/k3d 클러스터를 먼저 시작하세요.", "Configure a kubeconfig context or start a local kind/k3d cluster.")
    );
    return finalizeDoctor(checks, null, lang);
  }

  const context = ctxRes.stdout;
  const isLocal = LOCAL_CTX_RE.test(context);
  add(
    "INFO",
    "KUBE_CONTEXT",
    `context:${context}`,
    t(lang, `연결된 컨텍스트: ${context} (${isLocal ? "로컬" : "원격/운영 가능성 주의"})`, `Active context: ${context} (${isLocal ? "local" : "remote/production caution"})`),
    ""
  );

  // 2a. Nodes health
  const nodesRes = exec("kubectl", ["get", "nodes", "-o", "json"]);
  if (!nodesRes.ok) {
    add(
      "FAIL",
      "KUBE_UNREACHABLE",
      `context:${context}`,
      t(lang, "클러스터 API 서버에 연결할 수 없음", "Unable to reach Kubernetes API server"),
      nodesRes.stderr || "",
      t(lang, "클러스터가 켜져 있는지 또는 kubeconfig/VPN 상태를 확인하세요.", "Verify cluster availability, kubeconfig, or VPN connection.")
    );
    return finalizeDoctor(checks, context, lang);
  }

  const nodesJson = parseJsonSafe(nodesRes.stdout);
  const nodes = Array.isArray(nodesJson?.items) ? nodesJson.items : [];
  let readyNodes = 0;
  for (const n of nodes) {
    const nName = n?.metadata?.name || "node";
    const readyCond = (n?.status?.conditions || []).find((c) => c.type === "Ready");
    if (readyCond?.status === "True") {
      readyNodes++;
    } else {
      add(
        "FAIL",
        "KUBE_NODE_NOT_READY",
        `Node/${nName}`,
        t(lang, "노드가 Ready 상태가 아님", "Node is NotReady"),
        readyCond?.message || readyCond?.reason || "Unknown",
        `kubectl describe node ${nName}`
      );
    }
  }
  if (nodes.length > 0 && readyNodes === nodes.length) {
    add("PASS", "KUBE_NODES_READY", "nodes", t(lang, `모든 노드 정상 (${readyNodes}/${nodes.length} Ready)`, `All nodes Ready (${readyNodes}/${nodes.length})`), "");
  }

  // 2b. Pods health
  const podArgs = ["get", "pods", ...(namespace ? ["-n", namespace] : ["-A"]), "-o", "json"];
  const podsRes = exec("kubectl", podArgs);
  if (podsRes.ok) {
    const podsJson = parseJsonSafe(podsRes.stdout);
    const pods = Array.isArray(podsJson?.items) ? podsJson.items : [];
    let unhealthyPods = 0;

    for (const p of pods) {
      const pName = p?.metadata?.name || "pod";
      const pNs = p?.metadata?.namespace || "default";
      const pTarget = `${pNs}/${pName}`;
      const phase = p?.status?.phase || "";
      const statuses = [...(p?.status?.initContainerStatuses || []), ...(p?.status?.containerStatuses || [])];

      let flagged = false;
      for (const cs of statuses) {
        const waitReason = cs?.state?.waiting?.reason || "";
        const lastReason = cs?.lastState?.terminated?.reason || "";
        const restarts = Number(cs?.restartCount || 0);

        if (lastReason === "OOMKilled") {
          flagged = true;
          add(
            "FAIL",
            "KUBE_POD_OOMKILLED",
            pTarget,
            t(lang, `메모리 부족으로 강제 종료됨 (OOMKilled, 재시작 ${restarts}회)`, `Container OOMKilled (restarts: ${restarts})`),
            cs?.name ? `container: ${cs.name}` : "",
            `kubectl describe pod ${pName} -n ${pNs} && kubectl logs ${pName} -n ${pNs} --previous`
          );
        } else if (/CrashLoopBackOff|ImagePullBackOff|ErrImagePull|CreateContainerConfigError/i.test(waitReason)) {
          flagged = true;
          add(
            "FAIL",
            "KUBE_POD_ERROR",
            pTarget,
            t(lang, `파드 대기/오류 상태 (${waitReason})`, `Pod waiting in error state (${waitReason})`),
            cs?.state?.waiting?.message || "",
            `kubectl describe pod ${pName} -n ${pNs}`
          );
        } else if (restarts >= 3) {
          flagged = true;
          add(
            "WARN",
            "KUBE_POD_RESTARTS",
            pTarget,
            t(lang, `파드 재시작 횟수 높음 (${restarts}회)`, `High container restart count (${restarts})`),
            cs?.name ? `container: ${cs.name}` : "",
            `kubectl logs ${pName} -n ${pNs} --previous`
          );
        }
      }

      if (!flagged && phase === "Pending") {
        flagged = true;
        add(
          "WARN",
          "KUBE_POD_PENDING",
          pTarget,
          t(lang, "파드가 Pending 상태에 머물러 있음", "Pod stuck in Pending phase"),
          "",
          `kubectl describe pod ${pName} -n ${pNs}`
        );
      }

      if (flagged) unhealthyPods++;
    }

    if (pods.length > 0 && unhealthyPods === 0) {
      add("PASS", "KUBE_PODS_HEALTHY", "pods", t(lang, `조회된 파드 ${pods.length}개 모두 정상`, `All ${pods.length} inspected pods healthy`), "");
    }
  }

  // 2c. Live resource pressure (kubectl top nodes)
  const topRes = exec("kubectl", ["top", "nodes", "--no-headers"]);
  if (topRes.ok && topRes.stdout) {
    let pressureCount = 0;
    for (const line of topRes.stdout.split(/\r?\n/).filter(Boolean)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length >= 5) {
        const [nName, , cpuPctRaw, , memPctRaw] = cols;
        const cpuPct = parseInt(cpuPctRaw, 10);
        const memPct = parseInt(memPctRaw, 10);
        if (cpuPct >= 80 || memPct >= 80) {
          pressureCount++;
          add(
            "WARN",
            "KUBE_NODE_PRESSURE",
            `Node/${nName}`,
            t(lang, `노드 리소스 압박 (CPU ${cpuPct}%, RAM ${memPct}%)`, `High node resource usage (CPU ${cpuPct}%, RAM ${memPct}%)`),
            "",
            `kubectl top pods -A --sort-by=memory`
          );
        }
      }
    }
    if (pressureCount === 0) {
      add("PASS", "KUBE_METRICS_OK", "metrics-server", t(lang, "metrics-server 정상 및 노드 리소스 여유(<80%)", "metrics-server active and node utilization < 80%"), "");
    }
  } else {
    add(
      "INFO",
      "KUBE_NO_METRICS_SERVER",
      "metrics-server",
      t(lang, "metrics-server 미설치 (kubectl top / HPA CPU 계산 불가)", "metrics-server unavailable (kubectl top / HPA CPU scaling disabled)"),
      "",
      t(lang, "HPA를 쓰려면 metrics-server를 설치하세요.", "Install metrics-server to enable kubectl top and HPA.")
    );
  }

  // 2d. Warning events
  const evtArgs = ["get", "events", ...(namespace ? ["-n", namespace] : ["-A"]), "--field-selector", "type=Warning", "-o", "json"];
  const evtRes = exec("kubectl", evtArgs);
  if (evtRes.ok) {
    const evtJson = parseJsonSafe(evtRes.stdout);
    const items = Array.isArray(evtJson?.items) ? evtJson.items : [];
    const recent = items.slice(-3);
    for (const ev of recent) {
      const obj = ev?.involvedObject ? `${ev.involvedObject.kind}/${ev.involvedObject.name}` : "cluster";
      add(
        "WARN",
        "KUBE_WARNING_EVENT",
        obj,
        t(lang, `최근 클러스터 경고 (${ev.reason || "Warning"})`, `Recent cluster warning (${ev.reason || "Warning"})`),
        String(ev.message || "").slice(0, 160),
        ""
      );
    }
  }

  return finalizeDoctor(checks, context, lang);
}

function finalizeDoctor(checks, context, lang) {
  const counts = { PASS: 0, WARN: 0, FAIL: 0, INFO: 0 };
  for (const c of checks) counts[c.severity] = (counts[c.severity] || 0) + 1;
  const healthy = counts.FAIL === 0;
  const issues = checks.filter((c) => c.severity === "FAIL" || c.severity === "WARN");
  const aiPrompt =
    issues.length === 0
      ? lang === "ko"
        ? "현재 로컬 Docker 및 연결된 Kubernetes 클러스터에서 발견된 FAIL/WARN 동적 장애가 없습니다."
        : "No FAIL/WARN runtime issues detected in Docker or the active Kubernetes cluster."
      : (lang === "ko"
          ? "아래 실시간 k8s-guard doctor 진단에서 발견된 장애/경고의 원인과 복구 명령을 분석해 줘:\n\n"
          : "Analyze the live k8s-guard doctor findings below and provide exact troubleshooting steps:\n\n") +
        issues.map((i, idx) => `${idx + 1}. [${i.severity}] ${i.target} — ${i.title}${i.fixHint ? `\n   Cmd: ${i.fixHint}` : ""}`).join("\n");

  return {
    mode: "dynamic-doctor",
    context,
    healthy,
    counts,
    checks,
    aiPrompt,
  };
}
