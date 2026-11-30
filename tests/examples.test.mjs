import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const ROOT = new URL("..", import.meta.url);

function runCli(target) {
  const res = spawnSync("node", ["src/cli.mjs", target, "--json", "--lang", "ko"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return { status: res.status, data: JSON.parse(res.stdout) };
}

test("example 01-nodejs-api-risky fails with reliability, security, and selector errors", () => {
  const { status, data } = runCli("examples/01-nodejs-api-risky");
  assert.equal(status, 1);
  assert.equal(data.length, 2);
  const docker = data.find((r) => r.kind === "dockerfile");
  const k8s = data.find((r) => r.kind === "kubernetes");
  assert.ok(docker.counts.FAIL >= 2);
  assert.ok(k8s.counts.FAIL >= 4);
  assert.ok(k8s.findings.some((f) => f.ruleId === "K8S_RECREATE_STRATEGY"));
  assert.ok(k8s.findings.some((f) => f.ruleId === "K8S_SERVICE_SELECTOR_MISMATCH"));
});

test("example 02-nodejs-api-prod scores 100 across Dockerfile and Kubernetes", () => {
  const { status, data } = runCli("examples/02-nodejs-api-prod");
  assert.equal(status, 0);
  assert.equal(data.length, 2);
  for (const report of data) {
    assert.equal(report.score, 100);
    assert.equal(report.counts.FAIL, 0);
    assert.equal(report.counts.WARN, 0);
  }
});

test("example 03-nextjs-ssr-web passes with 100/100", () => {
  const { status, data } = runCli("examples/03-nextjs-ssr-web");
  assert.equal(status, 0);
  assert.equal(data.score, 100);
  assert.equal(data.counts.FAIL, 0);
  assert.equal(data.counts.WARN, 0);
});

test("example 04-async-worker-queue passes with HPA DB pool info", () => {
  const { status, data } = runCli("examples/04-async-worker-queue");
  assert.equal(status, 0);
  assert.equal(data.score, 100);
  assert.ok(data.findings.some((f) => f.ruleId === "K8S_HPA_DB_POOL"));
});

test("example 05-aws-eks-terraform catches EKS/NAT costs and open RDS port", () => {
  const { status, data } = runCli("examples/05-aws-eks-terraform");
  assert.equal(status, 1);
  assert.equal(data.kind, "terraform");
  const ids = new Set(data.findings.map((f) => f.ruleId));
  assert.ok(ids.has("TF_EKS_COST"));
  assert.ok(ids.has("TF_NAT_GATEWAY_COST"));
  assert.ok(ids.has("TF_OPEN_SENSITIVE_PORT"));
});
