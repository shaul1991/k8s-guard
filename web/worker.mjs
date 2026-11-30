import { auditContent } from "../src/audit.mjs";
import { assessK8sReadiness } from "../src/assess.mjs";

const COPY = {
  en: {
    title: "Kubernetes & Infra Safety Checklist",
    sub: "Paste AI-generated Kubernetes YAML, Dockerfile, or Terraform to catch outage, security, and AWS cost traps in seconds.",
    btn: "Run Audit",
    sampleBad: "Sample: Risky K8s Deployment",
    sampleGood: "Sample: Production-Ready K8s",
    sampleTf: "Sample: AWS EKS + NAT Trap",
    promptTitle: "Ready-to-Paste AI Fix Prompt",
    copy: "Copy Prompt",
    copied: "Copied!",
  },
  ko: {
    title: "쿠버네티스 & 인프라 안전장치 체크리스트",
    sub: "AI가 짠 Kubernetes YAML, Dockerfile, Terraform을 붙여넣으면 장애·보안·AWS 과금 함정을 10초 만에 잡아줍니다.",
    btn: "감사 실행",
    sampleBad: "샘플: 위험한 K8s 배포",
    sampleGood: "샘플: 안전한 운영 K8s",
    sampleTf: "샘플: AWS EKS + NAT 과금 함정",
    promptTitle: "바로 붙여넣는 AI 수정 프롬프트",
    copy: "프롬프트 복사",
    copied: "복사됨!",
  },
  ja: {
    title: "Kubernetes・インフラ安全チェックリスト",
    sub: "AIが生成したKubernetes YAML、Dockerfile、Terraformを貼り付けて障害・セキュリティ・AWS課金の罠を即座に検出します。",
    btn: "監査を実行",
    sampleBad: "サンプル: 危険なK8s",
    sampleGood: "サンプル: 安全なK8s",
    sampleTf: "サンプル: AWS EKS+NAT課金",
    promptTitle: "そのまま貼れるAI修正プロンプト",
    copy: "コピー",
    copied: "コピー完了!",
  },
  es: {
    title: "Checklist de Seguridad Kubernetes e Infra",
    sub: "Pega YAML de Kubernetes, Dockerfile o Terraform generado por IA para detectar fallos, riesgos y trampas de costos AWS.",
    btn: "Auditar",
    sampleBad: "Ejemplo: K8s riesgoso",
    sampleGood: "Ejemplo: K8s seguro",
    sampleTf: "Ejemplo: Trampa AWS EKS+NAT",
    promptTitle: "Prompt de corrección para IA",
    copy: "Copiar",
    copied: "¡Copiado!",
  },
  zh: {
    title: "Kubernetes 与基础设施安全检查清单",
    sub: "粘贴 AI 生成的 Kubernetes YAML、Dockerfile 或 Terraform，10 秒检测稳定性、安全与 AWS 计费陷阱。",
    btn: "运行检查",
    sampleBad: "示例: 高风险 K8s",
    sampleGood: "示例: 生产级 K8s",
    sampleTf: "示例: AWS EKS+NAT 计费陷阱",
    promptTitle: "可直接粘贴的 AI 修复提示词",
    copy: "复制提示词",
    copied: "已复制!",
  },
};

export function renderHtml(origin) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>k8s-guard · Free Kubernetes, Dockerfile & Terraform Safety Checklist</title>
  <meta name="description" content="Audit Kubernetes YAML, Dockerfile, and Terraform in 10 seconds for reliability, security, and AWS cost traps — zero install, MIT open source." />
  <link rel="canonical" href="${origin}/" />
  <style>
    :root { --bg:#f5f7f9; --card:#fff; --ink:#0f172a; --muted:#475569; --line:#e2e8f0; --brand:#0f172a; --accent:#10b981; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Pretendard","Segoe UI",sans-serif; background:var(--bg); color:var(--ink); line-height:1.55; }
    header { background:var(--brand); color:#fff; padding:32px 20px 36px; }
    .wrap { max-width:960px; margin:0 auto; }
    .top { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:16px; flex-wrap:wrap; }
    .top a { color:#cbd5e1; text-decoration:none; font-weight:600; font-size:14px; }
    select { background:rgba(255,255,255,0.12); color:#fff; border:1px solid rgba(255,255,255,0.25); border-radius:999px; padding:5px 12px; font-size:13px; }
    select option { color:var(--ink); background:#fff; }
    h1 { margin:0 0 8px; font-size:clamp(24px,4vw,34px); }
    .sub { margin:0 0 20px; color:#cbd5e1; max-width:720px; }
    textarea { width:100%; min-height:200px; padding:14px; border-radius:10px; border:1px solid #334155; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:13px; background:#0b1220; color:#e2e8f0; }
    .bar { display:flex; gap:8px; flex-wrap:wrap; margin-top:12px; align-items:center; }
    .btn { border:0; border-radius:8px; padding:10px 18px; font-weight:700; cursor:pointer; font-size:14px; }
    .btn-primary { background:var(--accent); color:#052e16; }
    .btn-ghost { background:rgba(255,255,255,0.12); color:#fff; border:1px solid rgba(255,255,255,0.22); font-size:12px; padding:7px 12px; }
    main { padding:24px 20px 60px; }
    .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:18px 20px; margin-bottom:16px; }
    .badge { display:inline-block; padding:2px 8px; border-radius:999px; font-size:12px; font-weight:700; margin-right:8px; }
    .FAIL { background:#fee2e2; color:#991b1b; }
    .WARN { background:#fef3c7; color:#92400e; }
    .PASS { background:#d1fae5; color:#065f46; }
    .INFO { background:#e0f2fe; color:#075985; }
    pre { background:#0f172a; color:#e2e8f0; padding:14px; border-radius:8px; white-space:pre-wrap; font-size:13px; }
    .hidden { display:none; }
  </style>
</head>
<body>
  <header>
    <div class="wrap">
      <div class="top">
        <a href="https://github.com/shaul1991/k8s-guard" target="_blank" rel="noopener">k8s-guard · Open Source (MIT)</a>
        <select id="lang">
          <option value="en">English</option>
          <option value="ko">한국어</option>
          <option value="ja">日本語</option>
          <option value="es">Español</option>
          <option value="zh">简体中文</option>
        </select>
      </div>
      <h1 id="t-title">Kubernetes & Infra Safety Checklist</h1>
      <p class="sub" id="t-sub">Paste AI-generated Kubernetes YAML, Dockerfile, or Terraform to catch outage, security, and AWS cost traps in seconds.</p>
      <textarea id="input" placeholder="Paste Kubernetes YAML, Dockerfile, or Terraform (.tf) here..."></textarea>
      <div class="bar">
        <button class="btn btn-primary" id="run-btn">Run Audit</button>
        <button class="btn btn-ghost" id="assess-btn">Assess K8s Readiness</button>
        <button class="btn btn-ghost" id="s-bad">Sample: Risky K8s Deployment</button>
        <button class="btn btn-ghost" id="s-good">Sample: Production-Ready K8s</button>
        <button class="btn btn-ghost" id="s-tf">Sample: AWS EKS + NAT Trap</button>
      </div>
      <div class="bar" style="color:#cbd5e1;font-size:12px;">
        <label>Hosts <input id="a-hosts" type="number" value="1" min="1" style="width:52px;padding:3px 6px;border-radius:6px;border:0;" /></label>
        <label>Peak× <input id="a-peak" type="number" value="2" min="1" style="width:52px;padding:3px 6px;border-radius:6px;border:0;" /></label>
        <label>Deploys/day <input id="a-deploys" type="number" value="1" min="0" style="width:52px;padding:3px 6px;border-radius:6px;border:0;" /></label>
        <label>Ops h/wk <input id="a-ops" type="number" value="2" min="0" style="width:52px;padding:3px 6px;border-radius:6px;border:0;" /></label>
        <label><input id="a-mc" type="checkbox" /> Multi-Cloud</label>
        <label><input id="a-ai" type="checkbox" /> AI/GPU</label>
      </div>
    </div>
  </header>
  <main class="wrap">
    <div id="out" class="hidden">
      <div class="card">
        <strong id="score-line" style="font-size:22px;"></strong>
        <div id="counts-line" style="margin-top:6px;color:var(--muted);"></div>
      </div>
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong id="t-prompt">Ready-to-Paste AI Fix Prompt</strong>
          <button class="btn" id="copy-btn" style="background:#0f172a;color:#fff;padding:6px 12px;font-size:12px;">Copy Prompt</button>
        </div>
        <pre id="prompt-box"></pre>
      </div>
      <div class="card" id="findings-box"></div>
    </div>
  </main>
  <script>
    const COPY = ${JSON.stringify(COPY)};
    const SAMPLES = {
      bad: \`apiVersion: apps/v1
kind: Deployment
metadata:
  name: lnkib-api
spec:
  replicas: 1
  template:
    metadata:
      labels:
        app: lnkib-api
    spec:
      containers:
        - name: api
          image: node:latest
          env:
            - name: DB_PASSWORD
              value: supersecret123
---
apiVersion: v1
kind: Service
metadata:
  name: lnkib-api-svc
spec:
  selector:
    app: wrong-label
  ports:
    - port: 80\`,
      good: \`apiVersion: apps/v1
kind: Deployment
metadata:
  name: lnkib-api
spec:
  replicas: 2
  template:
    metadata:
      labels:
        app: lnkib-api
    spec:
      securityContext:
        runAsNonRoot: true
      containers:
        - name: api
          image: ghcr.io/shaul1991/lnkib-api:v1.2.0
          resources:
            requests:
              cpu: 100m
              memory: 128Mi
            limits:
              cpu: 500m
              memory: 512Mi
          readinessProbe:
            httpGet:
              path: /health/ready
              port: 3000
          livenessProbe:
            httpGet:
              path: /health/live
              port: 3000
---
apiVersion: v1
kind: Service
metadata:
  name: lnkib-api-svc
spec:
  selector:
    app: lnkib-api
  ports:
    - port: 80\`,
      tf: \`resource "aws_eks_cluster" "main" {
  name     = "demo-eks"
  role_arn = aws_iam_role.eks.arn
}

resource "aws_nat_gateway" "nat" {
  allocation_id = aws_eip.nat.id
  subnet_id     = aws_subnet.public.id
}\`
    };
    const langEl = document.getElementById("lang");
    const urlLang = new URLSearchParams(location.search).get("lang");
    const navLang = (navigator.language || "en").slice(0,2);
    langEl.value = COPY[urlLang] ? urlLang : (COPY[navLang] ? navLang : "en");
    function applyCopy() {
      const c = COPY[langEl.value] || COPY.en;
      document.getElementById("t-title").textContent = c.title;
      document.getElementById("t-sub").textContent = c.sub;
      document.getElementById("run-btn").textContent = c.btn;
      document.getElementById("s-bad").textContent = c.sampleBad;
      document.getElementById("s-good").textContent = c.sampleGood;
      document.getElementById("s-tf").textContent = c.sampleTf;
      document.getElementById("t-prompt").textContent = c.promptTitle;
      document.getElementById("copy-btn").textContent = c.copy;
    }
    langEl.addEventListener("change", applyCopy);
    applyCopy();
    document.getElementById("s-bad").onclick = () => { document.getElementById("input").value = SAMPLES.bad; run(); };
    document.getElementById("s-good").onclick = () => { document.getElementById("input").value = SAMPLES.good; run(); };
    document.getElementById("s-tf").onclick = () => { document.getElementById("input").value = SAMPLES.tf; run(); };
    async function run() {
      const content = document.getElementById("input").value;
      if (!content.trim()) return;
      const res = await fetch("/api/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, lang: langEl.value === "ko" ? "ko" : "en" })
      });
      const data = await res.json();
      document.getElementById("out").classList.remove("hidden");
      document.getElementById("score-line").textContent = \`Score: \${data.score}/100 (\${data.kind})\`;
      document.getElementById("counts-line").textContent = \`FAIL: \${data.counts.FAIL} · WARN: \${data.counts.WARN} · PASS: \${data.counts.PASS} · INFO: \${data.counts.INFO}\`;
      document.getElementById("prompt-box").textContent = data.aiPrompt;
      const box = document.getElementById("findings-box");
      box.replaceChildren();
      for (const f of data.findings) {
        const row = document.createElement("div");
        row.style.cssText = "padding:10px 0;border-top:1px solid #e2e8f0;";
        const badge = document.createElement("span");
        badge.className = "badge " + f.severity;
        badge.textContent = f.severity;
        const title = document.createElement("strong");
        title.textContent = f.target + " — " + f.title;
        const detail = document.createElement("div");
        detail.style.cssText = "margin-top:4px;color:#475569;font-size:14px;";
        detail.textContent = f.fixHint || f.detail;
        row.append(badge, title, detail);
        box.append(row);
      }
    }
    document.getElementById("run-btn").onclick = run;
    document.getElementById("assess-btn").onclick = async () => {
      const composeText = document.getElementById("input").value;
      const res = await fetch("/api/assess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          composeText: composeText.includes("services:") ? composeText : undefined,
          hosts: Number(document.getElementById("a-hosts").value || 1),
          peakRatio: Number(document.getElementById("a-peak").value || 1),
          deploysPerDay: Number(document.getElementById("a-deploys").value || 1),
          opsHoursPerWeek: Number(document.getElementById("a-ops").value || 0),
          multiCloud: document.getElementById("a-mc").checked,
          aiGpu: document.getElementById("a-ai").checked,
          lang: langEl.value === "ko" ? "ko" : "en"
        })
      });
      const data = await res.json();
      document.getElementById("out").classList.remove("hidden");
      document.getElementById("score-line").textContent = \`K8s Readiness: \${data.score}/100 → \${data.recommendation}\`;
      document.getElementById("counts-line").textContent = data.summary;
      document.getElementById("prompt-box").textContent = JSON.stringify(data.opsGate, null, 2);
      const box = document.getElementById("findings-box");
      box.replaceChildren();
      for (const c of data.criteria) {
        const row = document.createElement("div");
        row.style.cssText = "padding:10px 0;border-top:1px solid #e2e8f0;";
        const badge = document.createElement("span");
        badge.className = "badge " + (c.met ? "PASS" : "INFO");
        badge.textContent = c.met ? "MET +" + c.points : "0/" + c.maxPoints;
        const title = document.createElement("strong");
        title.textContent = c.label + " (" + c.value + " / " + c.threshold + ")";
        const detail = document.createElement("div");
        detail.style.cssText = "margin-top:4px;color:#475569;font-size:14px;";
        detail.textContent = c.rationale;
        row.append(badge, title, detail);
        box.append(row);
      }
    };
    document.getElementById("copy-btn").onclick = async () => {
      await navigator.clipboard.writeText(document.getElementById("prompt-box").textContent);
      const c = COPY[langEl.value] || COPY.en;
      document.getElementById("copy-btn").textContent = c.copied;
      setTimeout(() => document.getElementById("copy-btn").textContent = c.copy, 1500);
    };
  </script>
</body>
</html>`;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const origin = url.origin;

    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        },
      });
    }

    if (url.pathname === "/api/assess" && request.method === "POST") {
      try {
        const body = await request.json();
        return Response.json(assessK8sReadiness(body || {}), {
          headers: { "Access-Control-Allow-Origin": "*" },
        });
      } catch (err) {
        return Response.json({ error: err instanceof Error ? err.message : "Invalid JSON" }, { status: 400 });
      }
    }

    if (url.pathname === "/api/audit" && request.method === "POST") {
      try {
        const body = await request.json();
        const content = typeof body?.content === "string" ? body.content : "";
        if (!content.trim()) {
          return Response.json({ error: "Missing content" }, { status: 400 });
        }
        const report = auditContent(content, {
          lang: body?.lang === "ko" ? "ko" : "en",
          type: body?.type,
        });
        return Response.json(report, { headers: { "Access-Control-Allow-Origin": "*" } });
      } catch (err) {
        return Response.json({ error: err instanceof Error ? err.message : "Invalid JSON" }, { status: 400 });
      }
    }

    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(renderHtml(origin), {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
        },
      });
    }

    return new Response("Not Found", { status: 404 });
  },
};
