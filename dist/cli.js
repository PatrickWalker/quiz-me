#!/usr/bin/env node
"use strict";

// src/cli.ts
var import_node_child_process2 = require("node:child_process");

// src/diff.ts
var import_node_child_process = require("node:child_process");
var import_node_crypto = require("node:crypto");
var EXCLUDE = ":!.quizme";
function git(args, cwd) {
  return (0, import_node_child_process.execFileSync)("git", args, { cwd, maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });
}
function resolveSha(ref, cwd) {
  return git(["rev-parse", "--verify", `${ref}^{commit}`], cwd).toString("utf8").trim();
}
function resolveMergeBase(base, head, cwd) {
  try {
    return git(["merge-base", base, head], cwd).toString("utf8").trim();
  } catch {
    return resolveSha(base, cwd);
  }
}
function computeDiffHash(baseSha, headSha, cwd) {
  const pin = ["--no-ext-diff", "--no-color", "--no-renames", "--full-index", "--src-prefix=a/", "--dst-prefix=b/"];
  const diff = git(["diff", "--binary", ...pin, baseSha, headSha, "--", ".", EXCLUDE], cwd);
  const names = git(["diff", "--name-only", "-z", "--no-renames", baseSha, headSha, "--", ".", EXCLUDE], cwd).toString("utf8").split("\0").filter(Boolean).sort();
  return { diffHash: (0, import_node_crypto.createHash)("sha256").update(diff).digest("hex"), changedFiles: names };
}

// src/gate.ts
var import_node_fs = require("node:fs");
var import_node_path = require("node:path");

// src/glob.ts
function globToRegExp(pattern) {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "*") {
      if (pattern[i + 1] === "*") {
        i++;
        if (pattern[i + 1] === "/") {
          i++;
          re += "(?:.*/)?";
        } else {
          re += ".*";
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${re}$`);
}
function matchesAny(path, patterns) {
  const normalized = path.replace(/\\/g, "/");
  const base = normalized.slice(normalized.lastIndexOf("/") + 1);
  return patterns.some((p) => {
    const pat = p.trim();
    if (!pat) return false;
    return globToRegExp(pat).test(pat.includes("/") ? normalized : base);
  });
}

// src/score.ts
var HINT_COST = { nudge: 0.1, pointer: 0.25 };
function computeQuestionScore(rubric_hit, hints) {
  if (rubric_hit.length === 0) return 0;
  if (hints.includes("reveal")) return 0;
  const hits = rubric_hit.filter(Boolean).length;
  let score = hits / rubric_hit.length;
  for (const h of hints) score -= HINT_COST[h] ?? 0;
  return Math.max(0, score);
}

// src/verify.ts
var EPS = 1e-9;
function validateReceipt(r) {
  const errors = [];
  if (!r || typeof r !== "object") return ["receipt is not an object"];
  const o = r;
  if (o.schema_version !== 1) errors.push(`unsupported schema_version: ${String(o.schema_version)}`);
  for (const k of ["created_at", "user", "branch", "base_sha", "code_sha", "diff_hash"]) {
    if (typeof o[k] !== "string" || !o[k]) errors.push(`missing or empty "${k}"`);
  }
  if (!Array.isArray(o.questions)) {
    errors.push('"questions" must be an array');
  } else {
    o.questions.forEach((q, i) => {
      const x = q;
      if (!x || typeof x !== "object") return errors.push(`questions[${i}] is not an object`);
      if (!Array.isArray(x.rubric_hit) || !x.rubric_hit.every((b) => typeof b === "boolean"))
        errors.push(`questions[${i}].rubric_hit must be an array of booleans`);
      if (!Array.isArray(x.hints) || !x.hints.every((h) => typeof h === "string"))
        errors.push(`questions[${i}].hints must be an array of strings`);
      if (x.principles !== void 0 && (!Array.isArray(x.principles) || !x.principles.every((p) => typeof p === "string")))
        errors.push(`questions[${i}].principles must be an array of strings`);
    });
  }
  return errors;
}
function pct(n) {
  return `${Math.round(n * 100)}%`;
}
function verifyReceipt(receipt, currentDiff, config) {
  const base = {
    config,
    currentDiffHash: currentDiff.diffHash,
    score: 0,
    questionCount: 0,
    perPrinciple: {}
  };
  const files = currentDiff.changedFiles;
  if (files.length === 0 || files.every((f) => matchesAny(f, config.skipPaths))) {
    const why = files.length === 0 ? "No reviewable changes." : `All ${files.length} changed file(s) match skip_paths (${config.skipPaths.join(", ")}).`;
    return { ...base, status: "skipped", reasons: [{ code: "skipped", message: why }] };
  }
  if (!receipt) {
    return {
      ...base,
      status: "missing",
      reasons: [{ code: "missing", message: "No quiz receipt found for this branch." }]
    };
  }
  const problems = validateReceipt(receipt);
  if (problems.length > 0) {
    return {
      ...base,
      status: "missing",
      reasons: problems.map((p) => ({ code: "invalid_receipt", message: `Invalid receipt: ${p}.` }))
    };
  }
  const summary = {
    user: receipt.user,
    branch: receipt.branch,
    createdAt: receipt.created_at,
    codeSha: receipt.code_sha,
    diffHash: receipt.diff_hash
  };
  const scores = receipt.questions.map((q) => computeQuestionScore(q.rubric_hit, q.hints));
  const score = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
  const acc = {};
  receipt.questions.forEach((q, i) => {
    for (const p of new Set(q.principles ?? [])) {
      const e = acc[p] ??= { sum: 0, n: 0 };
      e.sum += scores[i];
      e.n += 1;
    }
  });
  const perPrinciple = {};
  for (const p of Object.keys(acc).sort()) perPrinciple[p] = { questions: acc[p].n, score: acc[p].sum / acc[p].n };
  const result = { ...base, score, questionCount: scores.length, perPrinciple, receipt: summary };
  if (receipt.diff_hash !== currentDiff.diffHash) {
    return {
      ...result,
      status: "stale",
      reasons: [
        {
          code: "stale",
          message: `The code changed after the quiz (receipt diff ${receipt.diff_hash.slice(0, 12)}, current ${currentDiff.diffHash.slice(0, 12)}). Re-run the quiz and commit a new receipt.`
        }
      ]
    };
  }
  const reasons = [];
  if (scores.length < config.minQuestions)
    reasons.push({
      code: "too_few_questions",
      message: `${scores.length} question(s) answered; at least ${config.minQuestions} required.`
    });
  if (score + EPS < config.minScore)
    reasons.push({
      code: "below_score",
      message: `Score ${pct(score)} is below the minimum ${pct(config.minScore)}.`
    });
  return { ...result, status: reasons.length ? "fail" : "pass", reasons };
}

// src/gate.ts
function branchSlug(branch) {
  return branch.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "branch";
}
function findReceipt(dir, branch) {
  if (!(0, import_node_fs.existsSync)(dir)) return null;
  const slug = branch ? branchSlug(branch) : void 0;
  const found = [];
  for (const f of (0, import_node_fs.readdirSync)(dir).filter((n) => n.endsWith(".json"))) {
    let parsed;
    try {
      parsed = JSON.parse((0, import_node_fs.readFileSync)((0, import_node_path.join)(dir, f), "utf8"));
    } catch {
      parsed = { schema_version: 0, branch: slug && f === `${slug}.json` ? branch : void 0 };
    }
    const r = parsed;
    const matches = !branch || f === `${slug}.json` || r?.branch === branch;
    if (matches) found.push(r);
  }
  found.sort((a, b) => String(b?.created_at ?? "").localeCompare(String(a?.created_at ?? "")));
  return found[0] ?? null;
}
function runGate(o) {
  const head = resolveSha(o.headRef, o.cwd);
  const base = resolveMergeBase(o.baseRef, head, o.cwd);
  const diff = computeDiffHash(base, head, o.cwd);
  const receipt = findReceipt((0, import_node_path.join)(o.cwd ?? ".", o.receiptDir), o.branch);
  return verifyReceipt(receipt, diff, o.config);
}

// src/summary.ts
var BADGE = {
  pass: "\u2705 PASS",
  fail: "\u274C FAIL",
  stale: "\u26A0\uFE0F STALE",
  missing: "\u274C MISSING",
  skipped: "\u23ED\uFE0F SKIPPED"
};
var pct2 = (n) => `${Math.round(n * 100)}%`;
var cell = (s) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
function renderSummaryMarkdown(r) {
  const out = [];
  out.push(`## QuizMe gate: ${BADGE[r.status]}`, "");
  out.push("| Check | Result |", "|---|---|");
  out.push(`| Status | **${BADGE[r.status]}** |`);
  out.push(`| Mode | ${r.config.mode} |`);
  if (r.receipt) {
    out.push(`| Score | **${pct2(r.score)}** (minimum ${pct2(r.config.minScore)}) |`);
    out.push(`| Questions | **${r.questionCount}** (minimum ${r.config.minQuestions}) |`);
    out.push(`| Receipt | ${cell(r.receipt.user)}, ${cell(r.receipt.createdAt)}, branch \`${cell(r.receipt.branch)}\` |`);
  }
  out.push(`| Diff hash | \`${r.currentDiffHash.slice(0, 12)}\` |`);
  const principles = Object.entries(r.perPrinciple);
  if (principles.length > 0) {
    out.push("", "### By principle", "", "| Principle | Questions | Score |", "|---|---:|---:|");
    for (const [name, p] of principles) out.push(`| ${cell(name)} | ${p.questions} | ${pct2(p.score)} |`);
  }
  if (r.reasons.length > 0) {
    out.push("", "### Details", "");
    for (const reason of r.reasons) out.push(`- **${reason.code}**: ${cell(reason.message)}`);
  }
  if (r.config.mode === "advisory" && (r.status === "fail" || r.status === "stale" || r.status === "missing")) {
    out.push("", "> Advisory mode: this result does not block merging.");
  }
  return out.join("\n") + "\n";
}

// src/types.ts
var DEFAULT_CONFIG = {
  minScore: 0.7,
  minQuestions: 3,
  mode: "advisory",
  skipPaths: [".quizme/**", "*.md"]
};

// src/cli.ts
var USAGE = `quizme-gate hash --base <ref>
quizme-gate verify --base <sha> --head <sha> [--min-score 0.7] [--min-questions 3]
                   [--mode advisory|required] [--receipt-dir .quizme/receipts]
                   [--skip-paths ".quizme/**,*.md"] [--branch <name>] [--json]`;
function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) throw new Error(`Unexpected argument: ${a}`);
    const key = a.slice(2);
    if (key === "json") flags[key] = "true";
    else {
      const v = argv[++i];
      if (v === void 0) throw new Error(`Missing value for ${a}`);
      flags[key] = v;
    }
  }
  return flags;
}
function need(flags, k) {
  const v = flags[k];
  if (!v) throw new Error(`--${k} is required`);
  return v;
}
function num(v, fallback, name) {
  if (v === void 0) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${name} must be a number`);
  return n;
}
function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd !== "hash" && cmd !== "verify") {
    console.error(USAGE);
    return cmd === "--help" || cmd === "help" ? 0 : 2;
  }
  const flags = parseFlags(rest);
  if (cmd === "hash") {
    const head = resolveSha("HEAD");
    const baseSha = resolveMergeBase(need(flags, "base"), head);
    const { diffHash, changedFiles } = computeDiffHash(baseSha, head);
    if ((0, import_node_child_process2.execFileSync)("git", ["status", "--porcelain", "--untracked-files=no"]).toString().trim()) {
      console.error("warning: uncommitted changes are not part of the hash; commit them first.");
    }
    console.log(JSON.stringify({ base_sha: baseSha, code_sha: head, diff_hash: diffHash, changed_files: changedFiles }, null, 2));
    return 0;
  }
  const mode = flags.mode ?? DEFAULT_CONFIG.mode;
  if (mode !== "advisory" && mode !== "required") throw new Error("--mode must be advisory or required");
  const result = runGate({
    baseRef: need(flags, "base"),
    headRef: need(flags, "head"),
    branch: flags.branch,
    receiptDir: flags["receipt-dir"] ?? ".quizme/receipts",
    config: {
      minScore: num(flags["min-score"], DEFAULT_CONFIG.minScore, "min-score"),
      minQuestions: num(flags["min-questions"], DEFAULT_CONFIG.minQuestions, "min-questions"),
      mode,
      skipPaths: flags["skip-paths"] ? flags["skip-paths"].split(",") : DEFAULT_CONFIG.skipPaths
    }
  });
  console.log(flags.json ? JSON.stringify(result, null, 2) : renderSummaryMarkdown(result));
  const blocking = result.status === "fail" || result.status === "stale" || result.status === "missing";
  return mode === "required" && blocking ? 1 : 0;
}
try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error(`quizme-gate: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 2;
}
