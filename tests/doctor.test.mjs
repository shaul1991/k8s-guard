import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { runDoctor } from "../src/doctor.mjs";

const ROOT = new URL("..", import.meta.url);

function makeMockExec(map) {
  return (cmd, args) => {
    const key = `${cmd} ${args.join(" ")}`;
    for (const [pattern, res] of Object.entries(map)) {
      if (key.startsWith(pattern)) return res;
    }
    return { ok: false, stdout: "", stderr: "not mocked" };
  };
}

test("runDoctor reports healthy when Docker and Kubernetes cluster are healthy", () => {
  const execFn = makeMockExec({
    "docker --version": { ok: true, stdout: "Docker version 27.0.0", stderr: "" },
    "docker info": { ok: true, stdout: "27.0.0", stderr: "" },
    "docker ps": { ok: true, stdout: "api\tUp 2 hours\tnode:20-alpine", stderr: "" },
    "kubectl version": { ok: true, stdout: "{}", stderr: "" },
    "kubectl config current-context": { ok: true, stdout: "kind-local", stderr: "" },
    "kubectl get nodes": {
      ok: true,
      stdout: JSON.stringify({
        items: [{ metadata: { name: "kind-control-plane" }, status: { conditions: [{ type: "Ready", status: "True" }] } }],
      }),
      stderr: "",
    },
    "kubectl get pods": {
      ok: true,
      stdout: JSON.stringify({
        items: [{ metadata: { name: "web-1", namespace: "default" }, status: { phase: "Running", containerStatuses: [{ name: "web", restartCount: 0, state: { running: {} } }] } }],
      }),
      stderr: "",
    },
    "kubectl top nodes": { ok: true, stdout: "kind-control-plane   100m   10%   512Mi   25%", stderr: "" },
    "kubectl get events": { ok: true, stdout: JSON.stringify({ items: [] }), stderr: "" },
  });

  const report = runDoctor({ lang: "ko", execFn });
  assert.equal(report.healthy, true);
  assert.equal(report.counts.FAIL, 0);
  assert.equal(report.context, "kind-local");
  assert.ok(report.checks.some((c) => c.id === "KUBE_NODES_READY"));
  assert.ok(report.checks.some((c) => c.id === "KUBE_PODS_HEALTHY"));
  assert.ok(report.checks.some((c) => c.id === "KUBE_METRICS_OK"));
});

test("runDoctor detects Docker restarting, NotReady node, OOMKilled, CrashLoopBackOff, and node pressure", () => {
  const execFn = makeMockExec({
    "docker --version": { ok: true, stdout: "Docker version 27.0.0", stderr: "" },
    "docker info": { ok: true, stdout: "27.0.0", stderr: "" },
    "docker ps": { ok: true, stdout: "bad-worker\tRestarting (1) 5 seconds ago\tworker:v1", stderr: "" },
    "kubectl version": { ok: true, stdout: "{}", stderr: "" },
    "kubectl config current-context": { ok: true, stdout: "arn:aws:eks:ap-northeast-2:123:cluster/prod", stderr: "" },
    "kubectl get nodes": {
      ok: true,
      stdout: JSON.stringify({
        items: [{ metadata: { name: "node-1" }, status: { conditions: [{ type: "Ready", status: "False", reason: "KubeletNotReady" }] } }],
      }),
      stderr: "",
    },
    "kubectl get pods": {
      ok: true,
      stdout: JSON.stringify({
        items: [
          {
            metadata: { name: "api-oom", namespace: "prod" },
            status: {
              phase: "Running",
              containerStatuses: [{ name: "api", restartCount: 4, lastState: { terminated: { reason: "OOMKilled" } }, state: {} }],
            },
          },
          {
            metadata: { name: "worker-crash", namespace: "prod" },
            status: {
              phase: "Running",
              containerStatuses: [{ name: "worker", restartCount: 6, state: { waiting: { reason: "CrashLoopBackOff", message: "back-off" } } }],
            },
          },
        ],
      }),
      stderr: "",
    },
    "kubectl top nodes": { ok: true, stdout: "node-1   1800m   90%   3800Mi   95%", stderr: "" },
    "kubectl get events": {
      ok: true,
      stdout: JSON.stringify({
        items: [{ involvedObject: { kind: "Pod", name: "api-oom" }, reason: "OOMKilling", message: "Memory cgroup out of memory" }],
      }),
      stderr: "",
    },
  });

  const report = runDoctor({ lang: "en", execFn });
  assert.equal(report.healthy, false);
  const ids = new Set(report.checks.map((c) => c.id));
  assert.ok(ids.has("DOCKER_CONTAINER_UNHEALTHY"));
  assert.ok(ids.has("KUBE_NODE_NOT_READY"));
  assert.ok(ids.has("KUBE_POD_OOMKILLED"));
  assert.ok(ids.has("KUBE_POD_ERROR"));
  assert.ok(ids.has("KUBE_NODE_PRESSURE"));
  assert.ok(ids.has("KUBE_WARNING_EVENT"));
  assert.ok(report.aiPrompt.includes("OOMKilled"));
});

test("CLI doctor --json runs safely on current host", () => {
  const res = spawnSync("node", ["src/cli.mjs", "doctor", "--json", "--lang", "ko"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  assert.ok(res.status === 0 || res.status === 1);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.mode, "dynamic-doctor");
  assert.ok(Array.isArray(parsed.checks));
});
