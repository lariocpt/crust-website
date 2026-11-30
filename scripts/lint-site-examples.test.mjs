import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(new URL("./lint-site-examples.mjs", import.meta.url));
const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "website-site-gate-test-"));
  roots.push(root);
  const pkg = join(root, "packages/site");
  const put = (path, text = "") => {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  };
  return { root, pkg, put };
}

function run(pkg, temp) {
  return spawnSync(process.execPath, [checker, pkg], {
    encoding: "utf8",
    env: { ...process.env, TMPDIR: temp },
    timeout: 30_000,
  });
}

function assertFailure(result, message) {
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("lint-site-examples: FAILED");
  expect(result.stderr).toContain(message);
  expect(result.stderr).not.toContain("SKIPPED");
  expect(result.stdout).not.toContain("lint-site-examples: OK");
}

test("missing site checkout fails instead of skipping", () => {
  const f = fixture();
  assertFailure(run(f.pkg, f.root), "site package not found");
});

test("missing Bun definitions fail instead of skipping", () => {
  const f = fixture();
  f.put("packages/site/src/index.ts");
  assertFailure(run(f.pkg, f.root), "bun-types not resolvable");
});

test("incomplete Bun definition installation fails", () => {
  const f = fixture();
  f.put("packages/site/src/index.ts");
  f.put("node_modules/bun-types/package.json", "{}");
  assertFailure(run(f.pkg, f.root), "Bun type entry point missing");
});

test("missing local compiler fails without fetching one", () => {
  const f = fixture();
  f.put("packages/site/src/index.ts");
  f.put("node_modules/bun-types/index.d.ts");
  assertFailure(run(f.pkg, f.root), "local TypeScript compiler not found");
});

test("compiler failure is reported and temporary staging is removed", () => {
  const f = fixture();
  f.put("packages/site/src/index.ts");
  f.put("node_modules/bun-types/index.d.ts");
  f.put("node_modules/typescript/bin/tsc", 'console.error("synthetic compiler failure"); process.exit(2);');
  assertFailure(run(f.pkg, f.root), "synthetic compiler failure");
  expect(readdirSync(f.root).filter((name) => name.startsWith("crust-site-docs-"))).toEqual([]);
});

test("compiler receives extracted fences and staging is removed on success", () => {
  const f = fixture();
  f.put("packages/site/src/index.ts");
  f.put("node_modules/bun-types/index.d.ts");
  f.put("node_modules/typescript/bin/tsc", `
    const fs = require("node:fs");
    const path = require("node:path");
    const config = process.argv.at(-1);
    const dir = path.dirname(config);
    const files = fs.readdirSync(dir).filter(name => name.endsWith(".ts"));
    if (files.length < 16) process.exit(2);
    const options = JSON.parse(fs.readFileSync(config, "utf8"));
    if (options.compilerOptions.noEmit !== true) process.exit(3);
  `);
  const result = run(f.pkg, f.root);
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("ts fence(s) type-checked");
  expect(readdirSync(f.root).filter((name) => name.startsWith("crust-site-docs-"))).toEqual([]);
});

test("both GitHub build workflows require the shared pinned parity action", () => {
  const repo = fileURLToPath(new URL("..", import.meta.url));
  const pin = readFileSync(join(repo, "scripts/crust-revision.txt"), "utf8").trim();
  expect(pin).toMatch(/^[0-9a-f]{40}$/);
  expect(existsSync(join(repo, ".github/actions/check-parity/action.yml"))).toBe(true);
  for (const name of ["pr-checks.yml", "pages.yml"]) {
    const workflow = readFileSync(join(repo, ".github/workflows", name), "utf8");
    expect(workflow).toContain("uses: ./.github/actions/check-parity");
  }
});
