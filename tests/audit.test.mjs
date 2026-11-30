import test from "node:test";
import assert from "node:assert/strict";
import { parseYamlDocuments } from "../src/yaml.mjs";
import { auditK8sManifests, auditDockerfile, auditTerraform, auditContent } from "../src/audit.mjs";

test("parseYamlDocuments parses multi-document Deployment and Service", () => {
  const yaml = `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 2
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: api
          image: ghcr.io/org/api:v1.0.0
---
apiVersion: v1
kind: Service
metadata:
  name: web-svc
spec:
  selector:
    app: web
`;
  const docs = parseYamlDocuments(yaml);
  assert.equal(docs.length, 2);
  assert.equal(docs[0].kind, "Deployment");
  assert.equal(docs[0].spec.replicas, 2);
  assert.equal(docs[0].spec.template.spec.containers[0].name, "api");
  assert.equal(docs[1].kind, "Service");
  assert.equal(docs[1].spec.selector.app, "web");
});

test("auditK8sManifests catches missing resources, probes, secret, latest tag, and selector mismatch", () => {
  const bad = `
apiVersion: apps/v1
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
              value: mysecret
---
apiVersion: v1
kind: Service
metadata:
  name: lnkib-api-svc
spec:
  selector:
    app: wrong-app
`;
  const report = auditK8sManifests(bad, { lang: "en" });
  const ruleIds = new Set(report.findings.map((f) => f.ruleId));
  assert.ok(ruleIds.has("K8S_MISSING_RESOURCES"));
  assert.ok(ruleIds.has("K8S_MISSING_READINESS"));
  assert.ok(ruleIds.has("K8S_MISSING_LIVENESS"));
  assert.ok(ruleIds.has("K8S_SINGLE_REPLICA"));
  assert.ok(ruleIds.has("K8S_LATEST_TAG"));
  assert.ok(ruleIds.has("K8S_PLAINTEXT_SECRET"));
  assert.ok(ruleIds.has("K8S_SERVICE_SELECTOR_MISMATCH"));
  assert.ok(report.counts.FAIL >= 4);
  assert.ok(report.aiPrompt.includes("K8S") || report.aiPrompt.includes("FAIL"));
});

test("auditK8sManifests passes production-ready Deployment + Service + HPA DB pool info", () => {
  const good = `
apiVersion: apps/v1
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
      terminationGracePeriodSeconds: 30
      securityContext:
        runAsNonRoot: true
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: kubernetes.io/hostname
      containers:
        - name: api
          image: ghcr.io/shaul1991/lnkib-api:v1.2.0
          securityContext:
            allowPrivilegeEscalation: false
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
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: lnkib-api-hpa
spec:
  maxReplicas: 10
`;
  const report = auditK8sManifests(good, { lang: "ko" });
  assert.equal(report.counts.FAIL, 0);
  assert.equal(report.counts.WARN, 0);
  assert.equal(report.score, 100);
  assert.ok(report.findings.some((f) => f.ruleId === "K8S_HPA_DB_POOL"));
});

test("auditDockerfile detects root user, latest base, and plaintext secret", () => {
  const df = `
FROM node:latest
ENV API_TOKEN=hardcoded_token_123
CMD ["node", "server.js"]
`;
  const report = auditDockerfile(df, { lang: "en" });
  const ruleIds = new Set(report.findings.map((f) => f.ruleId));
  assert.ok(ruleIds.has("DOCKER_ROOT_USER"));
  assert.ok(ruleIds.has("DOCKER_LATEST_BASE"));
  assert.ok(ruleIds.has("DOCKER_SECRET_ENV"));
});

test("auditTerraform detects AWS EKS, NAT Gateway cost traps, and open DB port", () => {
  const tf = `
resource "aws_eks_cluster" "main" {
  name = "demo"
}
resource "aws_nat_gateway" "nat" {
  subnet_id = "subnet-123"
}
resource "aws_security_group_rule" "db" {
  from_port = 5432
  cidr_blocks = ["0.0.0.0/0"]
}
`;
  const report = auditContent(tf, { filename: "main.tf", lang: "ko" });
  const ruleIds = new Set(report.findings.map((f) => f.ruleId));
  assert.equal(report.kind, "terraform");
  assert.ok(ruleIds.has("TF_EKS_COST"));
  assert.ok(ruleIds.has("TF_NAT_GATEWAY_COST"));
  assert.ok(ruleIds.has("TF_OPEN_SENSITIVE_PORT"));
});

test("v0.2 rules detect Recreate strategy, single-node risk, missing PDB, graceful shutdown, and privilege escalation", () => {
  const yaml = `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: worker
spec:
  replicas: 2
  strategy:
    type: Recreate
  template:
    metadata:
      labels:
        app: worker
    spec:
      securityContext:
        runAsNonRoot: true
      containers:
        - name: worker
          image: ghcr.io/org/worker:v1.0.0
          resources:
            requests:
              cpu: 100m
              memory: 128Mi
            limits:
              cpu: 200m
              memory: 256Mi
          readinessProbe:
            httpGet:
              path: /ready
              port: 8080
          livenessProbe:
            httpGet:
              path: /live
              port: 8080
`;
  const report = auditK8sManifests(yaml, { lang: "en" });
  const ruleIds = new Set(report.findings.map((f) => f.ruleId));
  assert.ok(ruleIds.has("K8S_RECREATE_STRATEGY"));
  assert.ok(ruleIds.has("K8S_SINGLE_NODE_RISK"));
  assert.ok(ruleIds.has("K8S_MISSING_PDB"));
  assert.ok(ruleIds.has("K8S_GRACEFUL_SHUTDOWN"));
  assert.ok(ruleIds.has("K8S_PRIVILEGE_ESCALATION"));
});
