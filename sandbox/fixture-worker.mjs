// Fixture worker. Runs one assertion against one fixture inside a `--permission`
// child process. Reads a JSON request file, verifies the fixture hash, evaluates
// the requested export inside node:vm with a synchronous timeout, and writes a
// single JSON line to stdout. No filesystem writes, no network, no imports.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";

function emit(payload) {
  process.stdout.write(JSON.stringify(payload) + "\n");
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
  const { fixturePath, expectedSha256, functionName, args, timeoutMs } = request ?? {};
  if (
    typeof fixturePath !== "string" ||
    typeof expectedSha256 !== "string" ||
    typeof functionName !== "string" ||
    !Array.isArray(args) ||
    typeof timeoutMs !== "number"
  ) {
    emit({ status: "error", detail: "request fields missing" });
    return;
  }
  if (!/^[A-Za-z0-9._\/-]+$/.test(functionName)) {
    emit({ status: "error", detail: "invalid function name" });
    return;
  }

  let source;
  try {
    source = readFileSync(fixturePath);
  } catch {
    emit({ status: "error", detail: "fixture unreadable" });
    return;
  }
  const digest = createHash("sha256").update(source).digest("hex");
  if (digest !== expectedSha256) {
    emit({ status: "refused", detail: "fixture hash mismatch" });
    return;
  }

  const timeout = Math.min(Math.max(100, timeoutMs), 30000);
  const moduleObj = { exports: {} };
  const sandbox = {
    module: moduleObj,
    exports: moduleObj.exports,
    console: { log() {}, warn() {}, error() {}, info() {} },
    setTimeout() {
      throw new Error("timers are disabled in fixture evaluation");
    },
  };
  const context = vm.createContext(sandbox);

  try {
    const wrapper = "(function (module, exports) {\n" + source.toString("utf8") + "\n})";
    const factory = new vm.Script(wrapper, { filename: "fixture.js" }).runInContext(context, {
      timeout,
    });
    factory(moduleObj, moduleObj.exports);
  } catch (err) {
    emit({ status: "error", detail: `module load failed: ${err instanceof Error ? err.message : String(err)}` });
    return;
  }

  const exported = moduleObj.exports?.[functionName];
  if (typeof exported !== "function") {
    emit({ status: "error", detail: `missing export: ${functionName}` });
    return;
  }

  sandbox.__fn__ = exported;
  sandbox.__args__ = args;
  let value;
  try {
    const call = new vm.Script("__out__ = __fn__(...__args__)", { filename: "call.js" });
    call.runInContext(context, { timeout });
    value = context.__out__;
  } catch (err) {
    const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
    const message = err && typeof err === "object" && "message" in err ? String(err.message) : String(err);
    if (code === "ERR_SCRIPT_EXECUTION_TIMEOUT" || /timed out/i.test(message)) {
      emit({ status: "timeout", detail: "synchronous execution exceeded the vm timeout" });
      return;
    }
    emit({ status: "error", detail: message.slice(0, 300) || "call failed" });
    return;
  }

  let serialized;
  try {
    serialized = JSON.stringify(value === undefined ? { __undefined: true } : value);
  } catch {
    emit({ status: "error", detail: "return value is not JSON-serializable" });
    return;
  }
  emit({ status: "ok", value: serialized === undefined ? null : JSON.parse(serialized) });
}

main();
