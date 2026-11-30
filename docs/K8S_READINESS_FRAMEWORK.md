# When Should You Move to Kubernetes? (Objective Readiness Framework)

Before adopting Kubernetes—or running `k8s-guard` on production manifests—teams often ask: **"Do we actually need Kubernetes yet?"**

This framework replaces gut feelings with **6 measurable, objective metrics** to decide between staying on a single host (`Docker Compose`), moving to managed containers (`ECS Fargate` / `Cloud Run`), or adopting **Kubernetes (`EKS` / `k3s`)**.

---

## 1. The 6 Objective Metrics

| # | Metric | How to Measure | K8s Signal Threshold | Weight |
| :-: | :--- | :--- | :--- | :---: |
| **1** | **Traffic Burst Ratio**<br>*(Peak-to-Average)* | Peak RPS ÷ Normal Average RPS | **≥ 4×** (or idle hours ≥ 50%/day) | **20 pts** |
| **2** | **Independent Workloads**<br>*(Deployable Units)* | Distinct APIs, web apps, queue workers, cron/batch jobs | **≥ 5 workloads** | **20 pts** |
| **3** | **Host / VM Count**<br>*(Fleet Size)* | Number of VMs running your containers | **≥ 4 hosts** | **20 pts** |
| **4** | **Resource Skew**<br>*(Heterogeneity)* | Max worker RAM ÷ Min API RAM | **≥ 4×** (or GPU / headless browser mix) | **20 pts** |
| **5** | **Deploy Velocity & SLO** | Deploys per day & availability target | **≥ 3 deploys/day** & **SLO ≥ 99.9%** | **20 pts** |
| **6** | **Ops Capacity** *(Gate)* | Dedicated engineering hours/week for cluster ops | **≥ 4 hours/week** (or dedicated DevOps/SRE) | **Gate** |

> **Important**: Metric #6 (**Ops Capacity**) acts as a **hard gate**. Even if Metrics #1–#5 score 80+, adopting Kubernetes with **0 hours/week** of maintenance capacity creates operational risk rather than reliability.

---

## 2. Scoring & Decision Matrix

Add the points for each threshold met across Metrics #1–#5 (**0–100 points**), then apply Metric #6 (Ops Capacity):

| Score (Metrics #1–#5) | Ops Capacity (#6) | Recommended Architecture | Rationale |
| :---: | :---: | :--- | :--- |
| **0 – 35 pts** | Any | **Single Host (`Docker Compose`) + CDN + Managed DB** | Lowest cost and fastest iteration; avoid K8s control-plane and networking overhead. |
| **40 – 60 pts** | Any | **Managed Containers (`AWS ECS Fargate` / `Cloud Run` / `EC2 ASG + ALB`)** | Gains autoscaling and zero-downtime rollouts without managing a Kubernetes cluster. |
| **65 – 100 pts** | **Not Met (< 4h/wk)** | **Managed Containers (`ECS Fargate` / `Cloud Run`)** | You need scaling/isolation, but cannot afford K8s upgrade/CNI/RBAC maintenance. |
| **65 – 100 pts** | **Met (≥ 4h/wk)** | **Kubernetes (`EKS` / `GKE` / `k3s`) + `k8s-guard` CI Gate** | Orchestration, bin-packing, independent HPA/KEDA, and standardized GitOps pay off. |

---

## 3. Common Traps to Avoid

1. **Mistaking a DB bottleneck for a compute bottleneck**: Moving a slow-query or connection-starved app onto Kubernetes will not fix database saturation. Fix caching (CDN/Redis), connection pooling (`RDS Proxy`/`PgBouncer`), and async queues first.
2. **Splitting a small service prematurely**: A single modular monolith + 1 async worker + managed DB handles tens of thousands of DAU before needing microservices or Kubernetes.
3. **Ignoring hidden cloud fixed costs**: In AWS, an EKS control plane ($0.10/hr, ~$73/mo) and NAT Gateways (~$32–33/mo each) have **no free tier**. Run `k8s-guard` on your Terraform/YAML before provisioning.
