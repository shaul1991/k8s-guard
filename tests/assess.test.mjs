import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeDockerCompose, assessK8sReadiness } from "../src/assess.mjs";
import worker from "../web/worker.mjs";

const ROOT = new URL("..", import.meta.url);

test("analyzeDockerCompose counts services and detects heavy/GPU workloads", () => {
  const compose = `
services:
  web:
    image: node:20-alpine
  api:
    image: node:20-alpine
  browser-worker:
    image: mcr.microsoft.com/playwright:v1.40
  llm:
    image: vllm/vllm-openai:latest
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
`;
  const info = analyzeDockerCompose(compose);
  assert.equal(info.serviceCount, 4);
  assert.ok(info.heavyServices.includes("browser-worker"));
  assert.ok(info.heavyServices.includes("llm"));
  assert.equal(info.hasGpu, true);
});

test("assessK8sReadiness recommends DOCKER_COMPOSE for small single-host setup", () => {
  const res = assessK8sReadiness({
    peakRatio: 2,
    workloads: 2,
    hosts: 1,
    resourceSkew: 1,
    deploysPerDay: 1,
    slo: 99.5,
    opsHoursPerWeek: 1,
    lang: "ko",
  });
  assert.equal(res.recommendation, "DOCKER_COMPOSE");
  assert.equal(res.score, 0);
});

test("assessK8sReadiness gates to MANAGED_CONTAINERS when score >= 65 but opsHours < 4", () => {
  const res = assessK8sReadiness({
    peakRatio: 6,
    workloads: 6,
    hosts: 5,
    resourceSkew: 5,
    deploysPerDay: 5,
    slo: 99.95,
    opsHoursPerWeek: 1,
    lang: "en",
  });
  assert.equal(res.score, 100);
  assert.equal(res.opsGate.met, false);
  assert.equal(res.recommendation, "MANAGED_CONTAINERS");
});

test("assessK8sReadiness recommends KUBERNETES when score >= 65 and opsGate met", () => {
  const res = assessK8sReadiness({
    peakRatio: 5,
    workloads: 5,
    hosts: 4,
    aiGpu: true,
    opsHoursPerWeek: 6,
    lang: "ko",
  });
  assert.ok(res.score >= 65);
  assert.equal(res.opsGate.met, true);
  assert.equal(res.recommendation, "KUBERNETES");
});

test("CLI assess --file analyzes docker-compose.yml and outputs JSON", () => {
  const dir = mkdtempSync(join(tmpdir(), "k8s-assess-"));
  try {
    const file = join(dir, "docker-compose.yml");
    writeFileSync(file, "services:\n  api:\n    image: node:20\n  worker:\n    image: playwright:latest\n");
    const out = spawnSync(
      "node",
      ["src/cli.mjs", "assess", "--file", file, "--hosts", "2", "--ops-hours", "2", "--json", "--lang", "ko"],
      { cwd: ROOT, encoding: "utf8" }
    );
    assert.equal(out.status, 0);
    const parsed = JSON.parse(out.stdout);
    assert.equal(parsed.composeAnalysis.serviceCount, 2);
    assert.equal(parsed.recommendation, "DOCKER_COMPOSE");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Web worker POST /api/assess returns readiness assessment", async () => {
  const res = await worker.fetch(
    new Request("https://example.com/api/assess", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hosts: 5, peakRatio: 5, workloads: 6, resourceSkew: 5, opsHoursPerWeek: 8, lang: "en" }),
    })
  );
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.recommendation, "KUBERNETES");
});
