import { readFileSync } from "node:fs";
import { auditContent } from "./audit.mjs";
import { assessK8sReadiness } from "./assess.mjs";
import { runDoctor } from "./doctor.mjs";

const PKG = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const TOOLS = [
  {
    name: "audit_infra",
    description:
      "Audit Kubernetes YAML, Dockerfile, or Terraform text for reliability, security, and AWS cost traps, and generate an AI fix prompt.",
    inputSchema: {
      type: "object",
      properties: {
        content: { type: "string", description: "Raw YAML, Dockerfile, or Terraform content" },
        type: { type: "string", enum: ["kubernetes", "dockerfile", "terraform"], description: "Optional explicit format" },
        lang: { type: "string", enum: ["en", "ko"], default: "en" },
      },
      required: ["content"],
    },
  },
  {
    name: "assess_k8s_readiness",
    description:
      "Evaluate whether a service actually needs Kubernetes or should stay on Docker Compose / Managed Containers based on objective metrics and optional docker-compose.yml.",
    inputSchema: {
      type: "object",
      properties: {
        composeText: { type: "string" },
        peakRatio: { type: "number" },
        workloads: { type: "number" },
        hosts: { type: "number" },
        resourceSkew: { type: "number" },
        deploysPerDay: { type: "number" },
        slo: { type: "number" },
        opsHoursPerWeek: { type: "number" },
        multiCloud: { type: "boolean" },
        aiGpu: { type: "boolean" },
        advancedRouting: { type: "boolean" },
        lang: { type: "string", enum: ["en", "ko"], default: "en" },
      },
    },
  },
  {
    name: "run_k8s_doctor",
    description:
      "Run dynamic diagnostics on the active Docker daemon and Kubernetes cluster (NotReady nodes, OOMKilled/CrashLoopBackOff pods, metrics-server, warning events).",
    inputSchema: {
      type: "object",
      properties: {
        namespace: { type: "string", description: "Optional Kubernetes namespace filter" },
        lang: { type: "string", enum: ["en", "ko"], default: "en" },
      },
    },
  },
];

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function handleMessage(msg) {
  if (!msg || typeof msg !== "object") return;
  const { id, method, params } = msg;

  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "k8s-guard", version: PKG.version },
      },
    });
    return;
  }

  if (method === "notifications/initialized" || id === undefined) {
    return;
  }

  if (method === "ping") {
    send({ jsonrpc: "2.0", id, result: {} });
    return;
  }

  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    return;
  }

  if (method === "tools/call") {
    const name = params?.name;
    const args = params?.arguments || {};
    if (name === "assess_k8s_readiness") {
      const result = assessK8sReadiness(args);
      send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          isError: false,
        },
      });
      return;
    }
    if (name === "run_k8s_doctor") {
      const report = runDoctor({
        namespace: typeof args.namespace === "string" ? args.namespace : "",
        lang: args.lang === "ko" ? "ko" : "en",
      });
      send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(report, null, 2) }],
          isError: false,
        },
      });
      return;
    }
    if (name !== "audit_infra") {
      send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown tool: ${name}` } });
      return;
    }
    const content = typeof args.content === "string" ? args.content : "";
    if (!content.trim()) {
      send({ jsonrpc: "2.0", id, error: { code: -32602, message: "Missing non-empty 'content' argument" } });
      return;
    }
    const report = auditContent(content, {
      type: args.type,
      lang: args.lang === "ko" ? "ko" : "en",
    });
    send({
      jsonrpc: "2.0",
      id,
      result: {
        content: [{ type: "text", text: JSON.stringify(report, null, 2) }],
        isError: false,
      },
    });
    return;
  }

  send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
}

/**
 * Starts the newline-delimited JSON-RPC stdio MCP server.
 */
export function startMcpServer() {
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      try {
        handleMessage(JSON.parse(line));
      } catch (err) {
        send({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: err instanceof Error ? err.message : "Parse error" },
        });
      }
    }
  });
}
