import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import worker from "../web/worker.mjs";

test("CLI exits 1 on FAIL findings and outputs JSON", () => {
  const dir = mkdtempSync(join(tmpdir(), "k8s-guard-"));
  try {
    const file = join(dir, "deploy.yaml");
    writeFileSync(file, "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: app\nspec:\n  template:\n    spec:\n      containers:\n        - name: app\n          image: nginx:latest\n");
    const res = spawnSync("node", ["src/cli.mjs", file, "--json", "--lang", "ko"], {
      cwd: new URL("..", import.meta.url),
      encoding: "utf8",
    });
    assert.equal(res.status, 1);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.kind, "kubernetes");
    assert.ok(parsed.counts.FAIL > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("MCP stdio server handles initialize, tools/list, and tools/call", async () => {
  const child = spawn("node", ["src/cli.mjs", "mcp"], {
    cwd: new URL("..", import.meta.url),
    stdio: ["pipe", "pipe", "pipe"],
  });

  const responses = [];
  let buf = "";
  child.stdout.on("data", (chunk) => {
    buf += chunk.toString();
    let idx;
    while ((idx = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line) responses.push(JSON.parse(line));
    }
  });

  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + "\n");
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) + "\n");
  child.stdin.write(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "audit_infra", arguments: { content: "FROM node:latest", lang: "en" } },
    }) + "\n"
  );

  await new Promise((resolve) => {
    const timer = setInterval(() => {
      if (responses.length >= 3) {
        clearInterval(timer);
        resolve();
      }
    }, 20);
    setTimeout(() => {
      clearInterval(timer);
      resolve();
    }, 3000);
  });

  child.kill();
  assert.equal(responses.length, 3);
  assert.equal(responses[0].result.serverInfo.name, "k8s-guard");
  assert.equal(responses[1].result.tools[0].name, "audit_infra");
  const report = JSON.parse(responses[2].result.content[0].text);
  assert.equal(report.kind, "dockerfile");
  assert.ok(report.counts.FAIL >= 1);
});

test("Web worker serves HTML UI and handles POST /api/audit", async () => {
  const home = await worker.fetch(new Request("https://example.com/"));
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.ok(html.includes("k8s-guard"));

  const api = await worker.fetch(
    new Request("https://example.com/api/audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "FROM node:20-alpine\nUSER node\n", lang: "en" }),
    })
  );
  assert.equal(api.status, 200);
  const body = await api.json();
  assert.equal(body.kind, "dockerfile");
  assert.equal(body.counts.FAIL, 0);
});
