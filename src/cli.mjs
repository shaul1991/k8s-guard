#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { auditContent } from "./audit.mjs";
import { assessK8sReadiness } from "./assess.mjs";
import { runDoctor } from "./doctor.mjs";
import { startMcpServer } from "./mcp.mjs";

const SUPPORTED_EXTS = new Set([".yaml", ".yml", ".tf", ".json"]);

function printHelp() {
  console.log(`k8s-guard — Zero-dependency Kubernetes, Dockerfile & Terraform safety checker

Usage:
  k8s-guard <file-or-dir> [options]
  k8s-guard assess [options]
  k8s-guard doctor [--namespace <ns>] [--lang en|ko] [--json]
  k8s-guard mcp

Options:
  --lang <en|ko>      Output language (default: en)
  --json              Output JSON report
  --fail-on-warn      Exit 1 on WARN as well as FAIL
  -h, --help          Show help

Assess Options:
  --file <path>       Optional docker-compose.yml to auto-detect workloads & heavy images
  --peak-ratio <num>  Peak RPS / Average RPS (default: 1)
  --workloads <num>   Independent deployable workloads
  --hosts <num>       Number of VMs / hosts (default: 1)
  --skew <num>        Max worker RAM / Min API RAM
  --deploys <num>     Deploys per day (default: 1)
  --slo <num>         Target availability SLO % (default: 99)
  --ops-hours <num>   Weekly Ops hours available (default: 0)
  --multi-cloud       Require multi-cloud or on-prem portability
  --ai-gpu            Host AI / GPU inference workloads
  --advanced-routing  Require Canary, Service Mesh, or GitOps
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
  if (args[0] === "assess") {
    runAssessCli(args.slice(1));
    return;
  }
  if (args[0] === "doctor") {
    runDoctorCli(args.slice(1));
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

function runAssessCli(args) {
  const opts = { lang: "en" };
  let json = false;
  let filePath = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--file" && args[i + 1]) filePath = args[++i];
    else if (a === "--peak-ratio" && args[i + 1]) opts.peakRatio = Number(args[++i]);
    else if (a === "--workloads" && args[i + 1]) opts.workloads = Number(args[++i]);
    else if (a === "--hosts" && args[i + 1]) opts.hosts = Number(args[++i]);
    else if (a === "--skew" && args[i + 1]) opts.resourceSkew = Number(args[++i]);
    else if (a === "--deploys" && args[i + 1]) opts.deploysPerDay = Number(args[++i]);
    else if (a === "--slo" && args[i + 1]) opts.slo = Number(args[++i]);
    else if (a === "--ops-hours" && args[i + 1]) opts.opsHoursPerWeek = Number(args[++i]);
    else if (a === "--multi-cloud") opts.multiCloud = true;
    else if (a === "--ai-gpu") opts.aiGpu = true;
    else if (a === "--advanced-routing") opts.advancedRouting = true;
    else if (a === "--lang" && args[i + 1]) opts.lang = args[++i] === "ko" ? "ko" : "en";
    else if (a === "--json") json = true;
  }
  if (filePath) {
    opts.composeText = readFileSync(resolve(filePath), "utf8");
  }
  const result = assessK8sReadiness(opts);
  if (json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`\n=== Kubernetes Readiness Assessment — Score: ${result.score}/100 ===`);
  console.log(`Recommendation: ${result.recommendation}`);
  console.log(`Ops Gate (>= ${result.opsGate.requiredHoursPerWeek}h/wk): ${result.opsGate.met ? "PASS" : "NOT MET"} (${result.opsGate.opsHoursPerWeek}h/wk)`);
  console.log(`Summary: ${result.summary}\n`);
  for (const c of result.criteria) {
    console.log(`  [${c.met ? "MET" : "---"}] ${c.label}: ${c.value} (target ${c.threshold}) [+${c.points}/${c.maxPoints}]`);
    console.log(`         ${c.rationale}`);
  }
}

function runDoctorCli(args) {
  let lang = "en";
  let namespace = "";
  let json = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--lang" && args[i + 1]) lang = args[++i] === "ko" ? "ko" : "en";
    else if ((a === "--namespace" || a === "-n") && args[i + 1]) namespace = args[++i];
    else if (a === "--json") json = true;
  }
  const report = runDoctor({ lang, namespace });
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`\n=== k8s-guard doctor (Dynamic Diagnostics) ===`);
    console.log(`Status: ${report.healthy ? "HEALTHY" : "ISSUES DETECTED"} | PASS: ${report.counts.PASS} | WARN: ${report.counts.WARN} | FAIL: ${report.counts.FAIL} | INFO: ${report.counts.INFO}\n`);
    for (const c of report.checks) {
      const icon = c.severity === "PASS" ? "✓" : c.severity === "FAIL" ? "✗" : c.severity === "WARN" ? "!" : "i";
      console.log(`  [${icon}] [${c.severity}] ${c.target} — ${c.title}`);
      if (c.fixHint) console.log(`      Rx: ${c.fixHint}`);
    }
    if (report.counts.FAIL > 0 || report.counts.WARN > 0) {
      console.log(`\n--- AI Troubleshooting Prompt ---\n${report.aiPrompt}\n`);
    }
  }
  if (!report.healthy) process.exit(1);
}

main();
