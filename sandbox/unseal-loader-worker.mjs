// Loader-eval worker for lla_unseal. Runs one loader script inside a vm context with a
// stubbed fs and an instrumented crypto module, then reports captured key material and
// plaintext. The loader never sees the host filesystem, network or child processes.
import { promises as fsp } from "node:fs";
import vm from "node:vm";
import crypto from "node:crypto";
import bufferModule from "node:buffer";
import zlib from "node:zlib";
import pathModule from "node:path";

const MAX_PLAINTEXT = 24 * 1024 * 1024;
const MAX_NOTES = 40;

function result(status, detail, payload = {}) {
  process.stdout.write(JSON.stringify({ status, detail, ...payload }) + "\n");
}

function toBuffer(value, encoding) {
  if (Buffer.isBuffer(value)) return value;
  if (typeof value === "string") return Buffer.from(value, encoding ?? "utf8");
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  return Buffer.from(value ?? []);
}

async function main() {
  const requestPath = process.argv[2];
  if (!requestPath) {
    result("error", "missing request path");
    return;
  }
  let request;
  try {
    request = JSON.parse(await fsp.readFile(requestPath, "utf8"));
  } catch (err) {
    result("error", `unreadable request: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }

  const loaderSource = typeof request.loaderSource === "string" ? request.loaderSource : "";
  if (loaderSource.length === 0) {
    result("error", "empty loader source");
    return;
  }
  const ciphertexts = Array.isArray(request.ciphertexts)
    ? request.ciphertexts
        .slice(0, 4)
        .map((c) => ({ name: String(c.name ?? "blob.bin"), bytes: Buffer.from(String(c.b64 ?? ""), "base64") }))
    : [];
  const timeoutMs = Math.min(Math.max(Number(request.timeoutMs) || 5000, 500), 15000);

  const decipherCalls = [];
  const notes = [];
  const note = (line) => {
    if (notes.length < MAX_NOTES) notes.push(String(line).slice(0, 400));
  };

  const wrapCrypto = (real) =>
    new Proxy(real, {
      get(target, prop) {
        if (prop === "createDecipheriv") {
          return (algo, key, iv) => {
            const keyBuf = toBuffer(key);
            const ivBuf = iv === undefined || iv === null ? Buffer.alloc(0) : toBuffer(iv);
            const record = {
              scheme: `loader-eval:${String(algo ?? "unknown")}`,
              algo: String(algo ?? "unknown"),
              keyHex: keyBuf.toString("hex").slice(0, 128),
              ivHex: ivBuf.toString("hex").slice(0, 64),
              plaintext: null,
            };
            decipherCalls.push(record);
            const decipher = target.createDecipheriv(algo, key, iv);
            const chunks = [];
            return new Proxy(decipher, {
              get(dtarget, dprop) {
                if (dprop === "update") {
                  return (data, inputEncoding, outputEncoding) => {
                    const out = dtarget.update(data, inputEncoding, outputEncoding);
                    if (Buffer.isBuffer(out) && out.length > 0) chunks.push(out);
                    return out;
                  };
                }
                if (dprop === "final") {
                  return (outputEncoding) => {
                    const out = dtarget.final(outputEncoding);
                    if (Buffer.isBuffer(out) && out.length > 0) chunks.push(out);
                    const all = Buffer.concat(chunks);
                    if (all.length > 0 && all.length <= MAX_PLAINTEXT) record.plaintext = all;
                    return out;
                  };
                }
                const value = dtarget[dprop];
                return typeof value === "function" ? value.bind(dtarget) : value;
              },
            });
          };
        }
        const value = target[prop];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

  const fsStub = {
    readFileSync(p, opts) {
      const s = String(p);
      const match = ciphertexts.find((c) => s === c.name || s.endsWith(`/${c.name}`) || s.endsWith(c.name));
      if (match) {
        const encoding = typeof opts === "string" ? opts : opts?.encoding;
        return encoding ? match.bytes.toString(encoding === "binary" ? "latin1" : encoding) : Buffer.from(match.bytes);
      }
      if (s.endsWith("loader.js") || s === "loader.js") {
        return opts && (typeof opts === "string" ? true : opts.encoding) ? loaderSource : Buffer.from(loaderSource);
      }
      throw new Error(`EACCES loader-eval stub: ${s}`);
    },
    existsSync(p) {
      const s = String(p);
      return ciphertexts.some((c) => s === c.name || s.endsWith(c.name)) || s.endsWith("loader.js");
    },
    statSync(p) {
      const s = String(p);
      const match = ciphertexts.find((c) => s === c.name || s.endsWith(c.name));
      return { size: match ? match.bytes.length : loaderSource.length };
    },
  };

  const requireStub = (name) => {
    const normalized = String(name).replace(/^node:/, "");
    if (normalized === "crypto") return wrapCrypto(crypto);
    if (normalized === "buffer") return bufferModule;
    if (normalized === "zlib") {
      return new Proxy(zlib, {
        get(target, prop) {
          if (prop === "inflateRawSync" || prop === "inflateSync" || prop === "gunzipSync") {
            return (data, opts) => target[prop](data, { ...(opts ?? {}), maxOutputLength: MAX_PLAINTEXT });
          }
          const value = target[prop];
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    }
    if (normalized === "path" || normalized === "fs") return normalized === "path" ? pathModule : fsStub;
    throw new Error(`loader-eval stub denies require("${normalized}")`);
  };

  const module = { exports: {} };
  const sandbox = {
    module,
    exports: module.exports,
    require: requireStub,
    Buffer,
    URL,
    TextEncoder,
    TextDecoder,
    console: {
      log: note,
      warn: note,
      error: note,
      info: note,
      debug: note,
    },
    process: {
      env: {},
      argv: ["node", "loader.js"],
      platform: "linux",
      version: "v0",
      versions: { node: "0" },
      exit() {
        throw new Error("process.exit is not available in the loader-eval sandbox");
      },
      cwd() {
        return "/";
      },
    },
    setTimeout: () => 0,
    setInterval: () => 0,
    clearTimeout: () => {},
    clearInterval: () => {},
    __dirname: "/app",
    __filename: "/app/loader.js",
  };
  const context = vm.createContext(sandbox);

  try {
    const script = new vm.Script(loaderSource, { filename: "loader.js" });
    script.runInContext(context, { timeout: timeoutMs });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    result("error", `loader threw during evaluation: ${message.slice(0, 300)}`, { decipherCalls: [], notes });
    return;
  }

  const exported = module.exports;
  let candidate = null;
  if (typeof exported === "function") {
    candidate = exported;
  } else if (exported && typeof exported === "object") {
    const fns = Object.values(exported).filter((v) => typeof v === "function");
    if (fns.length === 1) candidate = fns[0];
  }
  if (candidate) {
    for (const entry of ciphertexts) {
      sandbox.__llaFn = candidate;
      sandbox.__llaBuf = entry.bytes;
      try {
        vm.runInContext("try { __llaFn(__llaBuf); } catch (e) { void e; }", context, { timeout: Math.min(timeoutMs, 4000) });
      } catch {
        // vm timeout on the export call ends this attempt; captured calls still count.
        break;
      }
    }
  }

  const serialized = decipherCalls.map((c) => ({
    scheme: c.scheme,
    algo: c.algo,
    keyHex: c.keyHex,
    ivHex: c.ivHex,
    plaintextB64: c.plaintext ? c.plaintext.toString("base64") : null,
  }));
  result("ok", null, { decipherCalls: serialized, notes });
}

main().catch((err) => {
  result("error", err instanceof Error ? err.message : String(err));
});
