// Recovery worker. Counterfactual dead-code elimination for one fixture, inside a
// `--permission` child process. One request = one elimination round: verifies the
// fixture hash, evaluates the accepted base over a fixed grid, tests each candidate
// deletion against the same grid, and reports which candidates preserve behavior.
// No filesystem writes, no network, no imports beyond node builtins.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";

const GRID_WALL_CAP_MS = 120000;
const CALL_TIMEOUT_MS = 200;

function emit(payload) {
  process.stdout.write(JSON.stringify(payload) + "\n");
}

function cutSource(source, ranges) {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  let out = "";
  let cursor = 0;
  for (const [start, end] of sorted) {
    if (start > cursor) out += source.slice(cursor, start);
    if (end > cursor) cursor = end;
  }
  out += source.slice(cursor);
  return out;
}

function evalModule(source, grid, deadline) {
  const moduleObj = { exports: {} };
  const sandbox = {
    module: moduleObj,
    exports: moduleObj.exports,
    console: { log() {}, warn() {}, error() {}, info() {} },
    setTimeout() {
      throw new Error("timers are disabled in recovery evaluation");
    },
  };
  const context = vm.createContext(sandbox);
  try {
    const wrapper = "(function (module, exports) {\n" + source + "\n})";
    const factory = new vm.Script(wrapper, { filename: "candidate.js" }).runInContext(context, { timeout: 5000 });
    factory(moduleObj, moduleObj.exports);
  } catch (err) {
    return { loadError: String(err && err.message || err).slice(0, 200) };
  }
  const outs = [];
  const call = new vm.Script("__out__ = __fn__(...__args__)", { filename: "call.js" });
  for (const [fn, args] of grid) {
    if (Date.now() > deadline) return { loadError: "recovery wall budget exceeded" };
    const target = moduleObj.exports?.[fn];
    if (typeof target !== "function") {
      outs.push({ missing: true });
      continue;
    }
    sandbox.__fn__ = target;
    sandbox.__args__ = args;
    try {
      call.runInContext(context, { timeout: CALL_TIMEOUT_MS });
      const value = context.__out__;
      let serialized;
      try {
        serialized = JSON.stringify(value === undefined ? { __undefined: true } : value);
      } catch {
        serialized = '"<unserializable>"';
      }
      outs.push({ value: serialized });
    } catch (err) {
      outs.push({ error: String(err && err.message || err).slice(0, 200) });
    }
  }
  return { outs };
}

function main() {
  const requestPath = process.argv[2];
  if (!requestPath) {
    emit({ status: "error", detail: "missing request path" });
    return;
  }
  let request;
  try {
    request = JSON.parse(readFileSync(requestPath, "utf8"));
  } catch {
    emit({ status: "error", detail: "request is unreadable or malformed" });
    return;
  }
  const { fixturePath, expectedSha256, grid, accepted, candidates } = request ?? {};
  if (
    typeof fixturePath !== "string" ||
    typeof expectedSha256 !== "string" ||
    !Array.isArray(grid) ||
    !Array.isArray(accepted) ||
    !Array.isArray(candidates)
  ) {
    emit({ status: "error", detail: "request fields missing" });
    return;
  }
  if (grid.length === 0 || grid.length > 512) {
    emit({ status: "error", detail: "grid size out of bounds" });
    return;
  }
  const validRanges = (list, cap) =>
    list.length <= cap &&
    list.every(
      (r) => Array.isArray(r) && r.length === 2 && Number.isInteger(r[0]) && Number.isInteger(r[1]) && r[0] >= 0 && r[1] > r[0],
    );
  if (!validRanges(accepted, 2048) || !validRanges(candidates, 8192)) {
    emit({ status: "error", detail: "range list malformed" });
    return;
  }

  let source;
  try {
    source = readFileSync(fixturePath, "utf8");
  } catch {
    emit({ status: "error", detail: "fixture unreadable" });
    return;
  }
  const digest = createHash("sha256").update(Buffer.from(source, "utf8")).digest("hex");
  if (digest !== expectedSha256) {
    emit({ status: "refused", detail: "fixture hash mismatch" });
    return;
  }

  const deadline = Date.now() + GRID_WALL_CAP_MS;
  const base = evalModule(cutSource(source, accepted), grid, deadline);
  if (base.loadError) {
    emit({ status: "error", detail: `base load failed: ${base.loadError}` });
    return;
  }
  const baseKey = JSON.stringify(base.outs);

  const passes = [];
  const failures = [];
  for (const range of candidates) {
    if (Date.now() > deadline) break;
    const attempt = evalModule(cutSource(source, [...accepted, range]), grid, deadline);
    if (attempt.loadError) {
      failures.push([range, "load"]);
      continue;
    }
    if (JSON.stringify(attempt.outs) === baseKey) passes.push(range);
    else failures.push([range, "diff"]);
  }

  const touches = (range, list) => list.some(([s, e]) => range[0] < e && s < range[1]);

  let acceptedPasses = passes;
  let unionOk = false;
  if (passes.length > 0) {
    const union = evalModule(cutSource(source, [...accepted, ...passes]), grid, deadline);
    unionOk = !union.loadError && JSON.stringify(union.outs) === baseKey;
    if (!unionOk) {
      const ordered = [...passes].sort((a, b) => b[1] - b[0] - (a[1] - a[0]));
      const kept = [];
      for (const range of ordered) {
        if (Date.now() > deadline) break;
        if (touches(range, accepted) || touches(range, kept)) continue;
        const attempt = evalModule(cutSource(source, [...accepted, ...kept, range]), grid, deadline);
        if (!attempt.loadError && JSON.stringify(attempt.outs) === baseKey) kept.push(range);
      }
      acceptedPasses = kept;
      unionOk = false;
    }
  }

  emit({
    status: "ok",
    data: {
      gridSize: grid.length,
      baseline: baseKey.length,
      passes: acceptedPasses,
      failures: failures.slice(0, 64),
      unionOk,
    },
  });
}

main();
