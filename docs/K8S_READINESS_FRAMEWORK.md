# When Should You Move to Kubernetes? (Objective Readiness Framework)

Before adopting Kubernetes—or running `k8s-guard` on production manifests—teams often ask: **"Do we actually need Kubernetes yet?"**

This framework combines **engineering/cost break-even math** with findings from **CNCF Cloud Native surveys & production engineering case studies** to decide between a single host (`Docker Compose`), managed containers (`AWS ECS Fargate` / `Cloud Run`), or **Kubernetes (`EKS` / `k3s`)**.

---

## 1. Core Quantitative Metrics (0–100 Points)

| # | Metric | Threshold | Weight | Quantitative Rationale |
| :-: | :--- | :--- | :---: | :--- |
| **1** | **Traffic Burst Ratio**<br>*(Peak ÷ Avg RPS)* | **≥ 4×** | **20** | EKS control plane ($73/mo) + system pods (~15–20% node overhead) add fixed costs. At < 2–3× burst, static VMs are cheaper; at ≥ 4×, autoscaling savings outweigh overhead. |
| **2** | **Independent Workloads** | **≥ 5** | **20** | At 4+ hosts × 5+ services (20+ placement combinations), manual SSH/Compose placement and failure recovery exceed K8s operational cost. |
| **3** | **Host / VM Count** | **≥ 4** | **20** | 1–3 VMs are manageable via Docker Compose & scripts; 4+ VMs trigger bin-packing, port, and cross-host service discovery friction. |
| **4** | **Resource Skew**<br>*(Max ÷ Min RAM)* | **≥ 4×** | **20** | Mixing 256MB APIs with 2GB+ headless browsers or AI workers on one OS risks OOM-killing critical APIs during memory spikes. |
| **5** | **Deploy Freq & SLO** | **≥ 3/day & ≥ 99.9%** | **20** | 99.9% SLO allows only **43.8 min/month** downtime. Deploying 3+ times/day with even 30s drops breaks the budget without automated readiness probes and rolling updates. |

---

## 2. Real-World Adoption Triggers (Bonus Signals from CNCF & Industry)

Even with moderate traffic, organizations adopt Kubernetes for these concrete architectural drivers (reported in CNCF surveys & engineering blogs):

| # | Driver | Signal | Bonus | Industry Context |
| :-: | :--- | :--- | :---: | :--- |
| **6** | **Multi-Cloud / On-Prem Portability** | Must run identically on AWS/GCP/on-prem | **+15** | Avoids vendor lock-in (e.g., ECS/Cloud Run) when customer environments or hybrid clouds require standard manifests. |
| **7** | **AI / GPU Inference Workloads** | Hosting LLM/ML inference or GPU scheduling | **+15** | CNCF surveys report **66% of organizations** run generative AI inference workloads on Kubernetes for GPU sharing & scaling. |
| **8** | **Advanced Traffic & GitOps** | Canary/Blue-Green, Service Mesh, ArgoCD | **+10** | Required when multiple product teams need namespace quotas, declarative GitOps, and progressive rollouts. |

---

## 3. Hard Gate: Ops Capacity & Cognitive Load

| Gate | Requirement | Why It Is a Hard Gate |
| :--- | :--- | :--- |
| **Ops Capacity** | **≥ 4 hours/week** (or dedicated DevOps/SRE) | Kubernetes releases ~3 minor versions/year (missing EKS standard support jumps control-plane cost 6× from $0.10 to $0.60/hr). CNCF surveys also cite **developer cultural friction & YAML cognitive load (47%)** as the #1 adoption challenge. |

---

## 4. Decision Matrix

| Total Score | Ops Capacity Gate | Recommended Architecture |
| :---: | :---: | :--- |
| **0 – 35 pts** | Any | **Single Host (`Docker Compose`) + CDN + Managed DB** |
| **40 – 64 pts** | Any | **Managed Containers (`AWS ECS Fargate` / `Cloud Run` / `EC2 ASG + ALB`)** |
| **65+ pts** | **Not Met (< 4h/wk)** | **Managed Containers (`ECS Fargate` / `Cloud Run`)** — avoid self-managed K8s overhead |
| **65+ pts** | **Met (≥ 4h/wk)** | **Kubernetes (`EKS` / `GKE` / `k3s`) + `k8s-guard` CI Gate** |

Run the built-in evaluator directly:
```sh
npx --yes --package=github:shaul1991/k8s-guard k8s-guard assess --file docker-compose.yml --hosts 2 --peak-ratio 3 --ops-hours 2
```
