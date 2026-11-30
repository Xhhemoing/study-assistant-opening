import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const DEFAULT_BASE_URL = "https://api.deepseek.com";
const MODELS = new Set(["deepseek-chat", "deepseek-reasoner"]);
const COOKIE_SECRET = new RegExp(
  [
    String.raw`(?<=(?:^|[\s=([{,:])|(?:^|\s)-[A-Za-z])(")([ \t]*[\w.-]*cookie[\w.-]*[ \t]*[:=][ \t]*)(?:\\.|[^"\\\r\n])*("?)`,
    String.raw`(?<=(?:^|[\s=([{,:])|(?:^|\s)-[A-Za-z])(')([ \t]*[\w.-]*cookie[\w.-]*[ \t]*[:=][ \t]*)(?:'\\''|\\.|[^'\\\r\n])*('?)`,
    String.raw`(?<=(?:^|[\s=([{,:])|(?:^|\s)-[A-Za-z])(` + "`" + String.raw`)([ \t]*[\w.-]*cookie[\w.-]*[ \t]*[:=][ \t]*)(?:\\.|[^` + "`" + String.raw`\\\r\n])*(` + "`" + String.raw`?)`,
    String.raw`\b([\w.-]*cookie[\w.-]*)([ \t]*["']?[ \t]*:[ \t]*)(?:"(?:\\.|[^"\\\r\n])*"(?=[ \t]*(?:[,}\])]|\r|\n|$))|'(?:'\\''|\\.|[^'\\\r\n])*'(?=[ \t]*(?:[,}\])]|\r|\n|$))|[^\r\n]+)`,
    String.raw`\b([\w.-]*cookie[\w.-]*)([ \t]*["']?[ \t]*=[ \t]*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:'\\''|\\.|[^'\\\r\n])*'|[^\r\n]+)`,
  ].join("|"),
  "gi",
);

export class QaError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function redactSecrets(text) {
  const escape = String.fromCharCode(27);
  let value = String(text).replace(new RegExp(escape + "\\[[0-9;?]*[A-Za-z]", "g"), "");
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (apiKey) {
    value = value.replaceAll(apiKey, "[redacted]");
    const escaped = JSON.stringify(apiKey).slice(1, -1);
    if (escaped !== apiKey) value = value.replaceAll(escaped, "[redacted]");
  }
  return value
    .replace(/-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\n]*PRIVATE KEY-----|$)/gi, "[redacted]")
    .replace(/\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis(?:s)?|mssql|sqlserver):\/\/[^\s"'`<>]+/gi, "[redacted-db]")
    .replace(/\bhttps?:\/\/[^\s"'`<>]+/gi, "[redacted-url]")
    .replace(/\b(?:Bearer|Basic)[ \t]+[^\s,"'`<>;]+/gi, "[redacted-auth]")
    .replace(COOKIE_SECRET, (_match, dqOpen, dqPrefix, dqClose, sqOpen, sqPrefix, sqClose, btOpen, btPrefix, btClose, colonKey, colonSep, eqKey, eqSep) => {
      if (dqOpen) return dqOpen + dqPrefix + "[REDACTED]" + dqClose;
      if (sqOpen) return sqOpen + sqPrefix + "[REDACTED]" + sqClose;
      if (btOpen) return btOpen + btPrefix + "[REDACTED]" + btClose;
      if (colonKey) return colonKey + colonSep + "[REDACTED]";
      return eqKey + eqSep + "[REDACTED]";
    })
    .replace(/\b((?:(?:__Host|__Secure)-)?(?:[\w.-]*aistudy[_-]?session|(?:next-auth\.|authjs\.)?session[-_]?token|connect\.sid|jsessionid|phpsessid|(?:auth|user|app|web)[-_]?session|sid))([ \t]*["']?[ \t]*[:=][ \t]*)(?:"(?:\\.|[^"\\\r\n])*"|'[^'\r\n]*'|[^;\s"',`<>]+)/gi, "$1$2[REDACTED]")
    .replace(/\b(?:sk-[\w-]+|gh[pousr]_[\w]+|github_pat_[\w]+|AKIA[A-Z0-9]{16})\b/g, "[redacted-token]")
    .replace(/\b([\w.-]*(?:api[_-]?key|access[_-]?key|password|passwd|authorization|credential|secret|token|database[_-]?url|connection[_-]?string|dsn)[\w.-]*|pat)[ \t]*["']?[ \t]*[:=][ \t]*(?:"(?:\\.|[^"\\])*"|'[^']*'|[^;\r\n,]+)?/gi, "$1=[redacted]")
    .replace(/\b(?:name|full[\s_-]?name|user[\s_-]?name|e[-\s_]?mail|phone|address|session[\s_-]?id|user[\s_-]?id|account[\s_-]?id)\s*["']?\s*[:=]\s*[^;\r\n,]+/gi, "[redacted-person]")
    .replace(/(?:姓名|手机号?|电子邮箱|邮箱|住址|身份证号?|学号|账号)\s*[:：=]\s*[^;；\r\n,，]+/g, "[redacted-person]")
    .replace(/\b[\w.!#$%&'*+/=?^_`{|}~-]+@[\w.-]+\.[a-z]{2,}\b/gi, "[redacted-email]")
    .replace(/(?:\b[a-z]:[/\\]|\\\\)[^\r\n"'`<>|]*?(?=\s+(?:and|or|at|in|from|on|then|with)\s|[),;\]}]|:\d|["'`<>|\r\n]|$)/gi, "[redacted-path]")
    .replace(/(?<![\w/:])\/(?:home|Users|tmp|var|etc|root|opt|mnt|srv|Volumes|workspace)\/[^\r\n"'`<>|]*?(?=\s+(?:and|or|at|in|from|on|then|with)\s|[),;\]}]|:\d|["'`<>|\r\n]|$)/g, "[redacted-path]")
    .replace(/(?<![\w/:])\/+(?:[^/\s"'`<>]+\/)+[^\s"'`<>,;)\]}]+/g, "[redacted-path]")
    .replace(/(?<![\w/:])\/(?:home|Users|tmp|var|etc|root|opt|mnt|srv|Volumes|workspace)(?=$|[\s"'`<>])/g, "[redacted-path]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b(?!(?:\.\d))/g, "[redacted-ip]")
    .replace(/(?<![\w.])(?:\+?\d{1,3}[ .-])?(?:\(\d{3}\)|\d{3})[ .-]\d{3}[ .-]\d{4}(?![\w.])/g, "[redacted-phone]");
}

const PRIVATE_FIELD = /apikey|accesskey|privatekey|token|secret|password|passwd|credentials?|authorization|cookie|session|databaseurl|connectionstring|dsn|email|phone|address|username|fullname|userid|accountid|studentid|profile|hostname|filepath|^id$|^name$|^user$|^path$|^ip$|^key$/;

export function sanitizeData(value) {
  if (typeof value === "string") return redactSecrets(value);
  if (Array.isArray(value)) return value.map(sanitizeData);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).flatMap(([key, entry]) => {
      const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
      return PRIVATE_FIELD.test(normalized) ? [] : [[redactSecrets(key), sanitizeData(entry)]];
    }));
  }
  return value;
}

export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function numberSetting(value, name, { integer = false, min = 0, max = Infinity } = {}) {
  if (typeof value === "string") value = value.trim() === "" ? NaN : Number(value);
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isSafeInteger(value))) {
    throw new QaError("INVALID_CONFIG", "Invalid numeric setting " + name + ".");
  }
  return value;
}

function endpointFor(baseUrl) {
  let endpoint;
  try {
    endpoint = new URL(baseUrl);
  } catch {
    throw new QaError("INVALID_BASE_URL", "Set DEEPSEEK_BASE_URL to an HTTPS base URL.");
  }
  const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(endpoint.hostname);
  if ((endpoint.protocol !== "https:" && !(loopback && endpoint.protocol === "http:"))
    || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new QaError("INVALID_BASE_URL", "Use HTTPS or loopback HTTP without credentials, query or fragment.");
  }
  endpoint.pathname = endpoint.pathname.replace(/\/+$/, "") + "/chat/completions";
  return endpoint;
}

function parseCompletion(content, model) {
  if (typeof content !== "string") throw new QaError("INVALID_JSON", "Completion content must be a JSON object.");
  let json = content.trim();
  if (model === "deepseek-reasoner") {
    const fenced = /^(?:[^{}\n`]*\s*)?```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(json);
    const prefixed = /^[^{}\n`]+\r?\n(\{[\s\S]*\})$/.exec(json);
    json = fenced?.[1] ?? prefixed?.[1] ?? json;
  }
  try {
    const data = JSON.parse(json);
    if (isObject(data)) return data;
  } catch {
    // Provider content cannot appear in errors.
  }
  throw new QaError("INVALID_JSON", "Completion content must contain one valid JSON object.");
}

export function createDeepSeekClient(options = {}) {
  const {
    dryRun = false, fetchImpl = globalThis.fetch, sleepImpl = sleep,
    baseUrl = process.env.DEEPSEEK_BASE_URL || DEFAULT_BASE_URL,
  } = options;
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!dryRun && !apiKey) throw new QaError("MISSING_API_KEY", "Set DEEPSEEK_API_KEY or use --dry-run.");
  const endpoint = dryRun ? null : endpointFor(baseUrl);
  const setting = (name, env, fallback, rules) => numberSetting(options[name] ?? process.env[env] ?? fallback, env, rules);
  const maxTotalTokens = setting("maxTotalTokens", "DEEPSEEK_MAX_TOTAL_TOKENS", 60_000, { integer: true });
  const maxRequests = setting("maxRequests", "DEEPSEEK_MAX_REQUESTS", 30, { integer: true });
  const maxEstimatedUsd = setting("maxEstimatedUsd", "DEEPSEEK_MAX_ESTIMATED_USD", 1, {});
  const usdPerMillionTokens = setting("usdPerMillionTokens", "DEEPSEEK_USD_PER_MILLION_TOKENS", 2, { min: Number.EPSILON });
  const timeoutMs = setting("timeoutMs", "DEEPSEEK_TIMEOUT_MS", 45_000, { integer: true, min: 1, max: 300_000 });
  const maxRetries = setting("maxRetries", "DEEPSEEK_MAX_RETRIES", 2, { integer: true, max: 4 });
  const retryDelayMs = numberSetting(options.retryDelayMs ?? 500, "retryDelayMs", { integer: true, max: 10_000 });
  let requests = 0;
  let tokens = 0;
  const official = endpoint?.origin === DEFAULT_BASE_URL;
  const estimatedUsd = (count) => (count / 1_000_000) * usdPerMillionTokens;

  function reserve(count) {
    if (requests >= maxRequests) throw new QaError("BUDGET_REQUESTS", "Request budget exhausted.");
    if (tokens + count > maxTotalTokens) throw new QaError("BUDGET_TOKENS", "Token budget exhausted.");
    if (estimatedUsd(tokens + count) > maxEstimatedUsd) throw new QaError("BUDGET_USD", "Estimated cost budget exhausted.");
    requests++;
    tokens += count;
  }

  async function complete({ model = "deepseek-chat", messages, maxTokens = 1024, fixture }) {
    if (!MODELS.has(model)) throw new QaError("INVALID_MODEL", "Use deepseek-chat or deepseek-reasoner.");
    if (!Array.isArray(messages) || !messages.length || !messages.every((message) => (
      ["system", "user", "assistant"].includes(message?.role) && typeof message.content === "string"
    ))) throw new QaError("INVALID_MESSAGES", "Provide text chat messages.");
    numberSetting(maxTokens, "maxTokens", { integer: true, min: 1, max: 65_536 });
    const thinking = model === "deepseek-reasoner";
    const payload = {
      model: official ? "deepseek-flash" : model,
      messages,
      max_tokens: maxTokens,
      stream: false,
      ...(official ? { thinking: { type: thinking ? "enabled" : "disabled" } } : {}),
      ...(official && thinking ? { reasoning_effort: "low" } : {}),
      ...(!thinking ? { response_format: { type: "json_object" }, temperature: 0 } : {}),
    };
    const requestBody = JSON.stringify(payload);
    // Byte count plus a framing allowance intentionally overestimates typical prompt usage.
    const reserved = Buffer.byteLength(requestBody) + 32 + maxTokens;
    if (dryRun) {
      if (!isObject(fixture)) throw new QaError("INVALID_FIXTURE", "Dry-run requires a JSON object fixture.");
      return { data: structuredClone(fixture), reasoningContent: "" };
    }

    for (let attempt = 0; ; attempt++) {
      reserve(reserved);
      const signal = AbortSignal.timeout(timeoutMs);
      let response;
      try {
        response = await fetchImpl(endpoint.href, {
          method: "POST",
          headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
          body: requestBody,
          redirect: "error",
          signal,
        });
      } catch {
        if (signal.aborted) throw new QaError("TIMEOUT", "DeepSeek request timed out.");
        throw new QaError("NETWORK", "DeepSeek request failed before a response was received.");
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        const status = response.status;
        if ((status === 429 || (status >= 500 && status <= 599)) && attempt < maxRetries) {
          await sleepImpl(retryDelayMs * 2 ** attempt);
          continue;
        }
        throw new QaError("HTTP_" + status, "DeepSeek returned HTTP " + status + ".");
      }
      let body;
      try {
        body = await response.json();
      } catch {
        if (signal.aborted) throw new QaError("TIMEOUT", "DeepSeek response timed out.");
        throw new QaError("INVALID_RESPONSE", "DeepSeek response was not valid JSON.");
      }
      const used = body?.usage?.total_tokens;
      if (Number.isSafeInteger(used) && used > 0) {
        tokens += used - reserved;
        if (tokens > maxTotalTokens) throw new QaError("BUDGET_TOKENS", "Reported usage exceeded the token budget.");
        if (estimatedUsd(tokens) > maxEstimatedUsd) throw new QaError("BUDGET_USD", "Reported usage exceeded the estimated cost budget.");
      }
      const choice = body?.choices?.[0];
      if (choice?.finish_reason !== "stop") throw new QaError("INCOMPLETE_RESPONSE", "DeepSeek did not finish the completion.");
      const data = parseCompletion(choice.message?.content, model);
      const reasoning = choice.message.reasoning_content;
      return { data, reasoningContent: typeof reasoning === "string" ? redactSecrets(reasoning) : "" };
    }
  }

  return { complete, usage: () => ({ requests, tokens, estimatedUsd: estimatedUsd(tokens) }) };
}

export function runCli(importUrl, main) {
  if (!process.argv[1] || pathToFileURL(process.argv[1]).href !== importUrl) return;
  main(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  }).catch((error) => {
    const detail = error instanceof QaError ? error.code + ": " + error.message : "RUN_FAILED: QA command failed.";
    console.error(redactSecrets(detail));
    process.exitCode = 1;
  });
}
