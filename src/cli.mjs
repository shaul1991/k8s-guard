#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { auditContent } from "./audit.mjs";
import { startMcpServer } from "./mcp.mjs";

const SUPPORTED_EXTS = new Set([".yaml", ".yml", ".tf", ".json"]);

function printHelp() {
  console.log(`k8s-guard — Zero-dependency Kubernetes, Dockerfile & Terraform safety checker

Usage:
  k8s-guard <file-or-dir> [options]
  k8s-guard mcp

Options:
  --lang <en|ko>      Output language (default: en)
  --json              Output JSON report
  --fail-on-warn      Exit 1 on WARN as well as FAIL
  -h, --help          Show help
`);
}

function collectFiles(targetPath) {
  const abs = resolve(targetPath);
  const st = statSync(abs);
  if (st.isFile()) return [abs];
  const files = [];
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const full = join(abs, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(full));
    } else if (
      entry.isFile() &&
      (entry.name.toLowerCase().includes("dockerfile") || SUPPORTED_EXTS.has(extname(entry.name).toLowerCase()))
    ) {
      files.push(full);
    }
  }
  return files;
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    printHelp();
    process.exit(0);
  }
  if (args[0] === "mcp") {
    startMcpServer();
    return;
  }

  let target = null;
  let lang = "en";
  let json = false;
  let failOnWarn = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--lang" && args[i + 1]) {
      lang = args[++i] === "ko" ? "ko" : "en";
    } else if (a === "--json") {
      json = true;
    } else if (a === "--fail-on-warn") {
      failOnWarn = true;
    } else if (!a.startsWith("-")) {
      target = a;
    }
  }

  if (!target) {
    printHelp();
    process.exit(2);
  }

  let files;
  try {
    files = collectFiles(target);
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }

  if (files.length === 0) {
    console.error("No Kubernetes YAML, Dockerfile, or Terraform files found.");
    process.exit(2);
  }

  const results = files.map((file) => {
    const content = readFileSync(file, "utf8");
    return { file, ...auditContent(content, { filename: file, lang }) };
  });

  const hasFail = results.some((r) => r.counts.FAIL > 0);
  const hasWarn = results.some((r) => r.counts.WARN > 0);

  if (json) {
    console.log(JSON.stringify(results.length === 1 ? results[0] : results, null, 2));
  } else {
    for (const r of results) {
      console.log(`\n=== ${r.file} (${r.kind}) — Score: ${r.score}/100 ===`);
      console.log(`PASS: ${r.counts.PASS} | WARN: ${r.counts.WARN} | FAIL: ${r.counts.FAIL} | INFO: ${r.counts.INFO}`);
      for (const f of r.findings) {
        console.log(`  [${f.severity}] ${f.target} — ${f.title}`);
        if (f.fixHint && (f.severity === "FAIL" || f.severity === "WARN")) {
          console.log(`         Fix: ${f.fixHint}`);
        }
      }
      if (r.counts.FAIL > 0 || r.counts.WARN > 0) {
        console.log(`\n--- AI Fix Prompt ---\n${r.aiPrompt}\n`);
      }
    }
  }

  if (hasFail || (failOnWarn && hasWarn)) {
    process.exit(1);
  }
}

main();
