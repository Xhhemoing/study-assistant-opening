import { randomBytes } from "node:crypto";
import { lstat, open, realpath, rename, stat, unlink } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export const MAX_INPUT_BYTES = 20 * 1024 * 1024;
export const MAX_PRICING_BYTES = 2 * 1024 * 1024;
export const MAX_RECORDS = 200_000;
export const MAX_LATENCY_MS = 3_600_000;
export const DEFAULT_DAILY_BUDGET_CENTS = 50;

export const DEMO_BANNER = "DEMO SYNTHETIC DATASET — NOT PRODUCTION BILLING DATA";

/**
 * Exact 15 MODEL_TASKS keys from packages/ai/src/opening/model-tasks.ts.
 */
export const KNOWN_MODEL_TASK_KEYS = Object.freeze([
  "tutor.listen",
  "tutor.hint",
  "tutor.explain",
  "tutor.think_together",
  "materials.recognize-page",
  "teaching.compile-visual",
  "knowledge.extract",
  "teaching.solve",
  "teaching.compile",
  "practice.grade-text",
  "practice.exam",
  "practice.grade-photo",
  "practice.recognize-photo",
  "settings.probe",
  "media.transcribe",
]);

/**
 * Exact ledger `purpose` names associated with MODEL_TASKS.
 */
export const KNOWN_LEDGER_PURPOSES = Object.freeze([
  "tutor",
  "recognize-source-page",
  "compile-teaching-unit",
  "build-course-knowledge",
  "teaching-solve",
  "grade-text",
  "course-exam",
  "grade-photo",
  "recognize-photo-question",
  "probe",
  "transcribe",
]);

export const KNOWN_MODEL_TASKS = Object.freeze(
  new Set([...KNOWN_MODEL_TASK_KEYS, ...KNOWN_LEDGER_PURPOSES]),
);

export const VALID_STATUSES = Object.freeze(
  new Set(["ok", "error", "timeout", "rate_limited", "budget_exceeded"]),
);

/**
 * Baseline reference rates in cents per 1,000,000 tokens.
 * Override with `--pricing <path>` using actual contracted provider rates for billing audits.
 */
export const DEFAULT_MODEL_PRICING = Object.freeze({
  "gpt-6-luna": Object.freeze({
    inputCentsPerMillion: 25,
    cachedInputCentsPerMillion: 5,
    outputCentsPerMillion: 100,
  }),
  "gpt-6.2-sol": Object.freeze({
    inputCentsPerMillion: 125,
    cachedInputCentsPerMillion: 25,
    outputCentsPerMillion: 500,
  }),
  "gpt-6.2-astra": Object.freeze({
    inputCentsPerMillion: 300,
    cachedInputCentsPerMillion: 75,
    outputCentsPerMillion: 1200,
  }),
  "deepseek-chat": Object.freeze({
    inputCentsPerMillion: 27,
    cachedInputCentsPerMillion: 7,
    outputCentsPerMillion: 110,
  }),
  "deepseek-reasoner": Object.freeze({
    inputCentsPerMillion: 55,
    cachedInputCentsPerMillion: 14,
    outputCentsPerMillion: 219,
  }),
  "glm-5.3": Object.freeze({
    inputCentsPerMillion: 40,
    cachedInputCentsPerMillion: 10,
    outputCentsPerMillion: 160,
  }),
  "gemini-2.5-flash": Object.freeze({
    inputCentsPerMillion: 15,
    cachedInputCentsPerMillion: 4,
    outputCentsPerMillion: 60,
  }),
  "gemini-2.5-pro": Object.freeze({
    inputCentsPerMillion: 125,
    cachedInputCentsPerMillion: 31,
    outputCentsPerMillion: 1000,
  }),
  "gpt-4o-mini": Object.freeze({
    inputCentsPerMillion: 15,
    cachedInputCentsPerMillion: 7.5,
    outputCentsPerMillion: 60,
  }),
  "gpt-4o": Object.freeze({
    inputCentsPerMillion: 250,
    cachedInputCentsPerMillion: 125,
    outputCentsPerMillion: 1000,
  }),
  "claude-sonnet-4": Object.freeze({
    inputCentsPerMillion: 300,
    cachedInputCentsPerMillion: 30,
    outputCentsPerMillion: 1500,
  }),
});

const STRICT_DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const STRICT_ISO_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d{1,9}))?(Z|([+-])([01]\d|2[0-3]):([0-5]\d))$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export class ModelCostAuditError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ModelCostAuditError";
    this.code = code;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function roundMetric(value, decimals = 6) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const rounded = Number(value.toFixed(decimals));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function compareStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function nearestRankPercentile(sortedAsc, percentile) {
  const n = sortedAsc.length;
  if (n === 0) return null;
  const idx = Math.min(n - 1, Math.max(0, Math.ceil((percentile / 100) * n) - 1));
  return sortedAsc[idx];
}

function isValidCalendarDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year
    && dt.getUTCMonth() === month - 1
    && dt.getUTCDate() === day
  );
}

function parseStrictUtcDay(rawValue, recordIndex, fieldName) {
  if (typeof rawValue !== "string") {
    throw new ModelCostAuditError(
      "INVALID_RECORD",
      `Record #${recordIndex}: field "${fieldName}" must be a strict YYYY-MM-DD date or ISO-8601 timestamp string.`,
    );
  }
  const value = rawValue.trim();
  const dayMatch = STRICT_DAY_PATTERN.exec(value);
  if (dayMatch) {
    const year = Number(dayMatch[1]);
    const month = Number(dayMatch[2]);
    const day = Number(dayMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      throw new ModelCostAuditError(
        "INVALID_RECORD",
        `Record #${recordIndex}: field "${fieldName}" is not a valid calendar date ("${value}").`,
      );
    }
    return value;
  }

  const tsMatch = STRICT_ISO_TIMESTAMP_PATTERN.exec(value);
  if (!tsMatch) {
    throw new ModelCostAuditError(
      "INVALID_RECORD",
      `Record #${recordIndex}: field "${fieldName}" must be strict YYYY-MM-DD or ISO-8601 with timezone ("Z" or "+/-HH:MM").`,
    );
  }

  const year = Number(tsMatch[1]);
  const month = Number(tsMatch[2]);
  const day = Number(tsMatch[3]);
  const hour = Number(tsMatch[4]);
  const minute = Number(tsMatch[5]);
  const second = Number(tsMatch[6]);
  const frac = tsMatch[7] ? Number(tsMatch[7].slice(0, 3).padEnd(3, "0")) : 0;

  if (!isValidCalendarDate(year, month, day)) {
    throw new ModelCostAuditError(
      "INVALID_RECORD",
      `Record #${recordIndex}: field "${fieldName}" contains an invalid calendar date.`,
    );
  }

  let utcMs = Date.UTC(year, month - 1, day, hour, minute, second, frac);
  if (tsMatch[8] !== "Z") {
    const sign = tsMatch[9] === "+" ? 1 : -1;
    const offsetHours = Number(tsMatch[10]);
    const offsetMinutes = Number(tsMatch[11]);
    utcMs -= sign * (offsetHours * 60 + offsetMinutes) * 60_000;
  }

  const utcDate = new Date(utcMs);
  const y = String(utcDate.getUTCFullYear()).padStart(4, "0");
  const m = String(utcDate.getUTCMonth() + 1).padStart(2, "0");
  const d = String(utcDate.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function validatePricingRate(modelName, rawRate) {
  if (typeof modelName !== "string" || modelName.trim().length === 0 || FORBIDDEN_KEYS.has(modelName.trim())) {
    throw new ModelCostAuditError(
      "INVALID_PRICING",
      `Invalid model name in pricing table: "${String(modelName)}".`,
    );
  }
  if (!isPlainObject(rawRate)) {
    throw new ModelCostAuditError(
      "INVALID_PRICING",
      `Pricing entry for model "${modelName}" must be an object.`,
    );
  }
  const { inputCentsPerMillion, outputCentsPerMillion, cachedInputCentsPerMillion } = rawRate;
  if (typeof inputCentsPerMillion !== "number" || !Number.isFinite(inputCentsPerMillion) || inputCentsPerMillion < 0) {
    throw new ModelCostAuditError(
      "INVALID_PRICING",
      `Pricing for "${modelName}": inputCentsPerMillion must be a non-negative finite number.`,
    );
  }
  if (typeof outputCentsPerMillion !== "number" || !Number.isFinite(outputCentsPerMillion) || outputCentsPerMillion < 0) {
    throw new ModelCostAuditError(
      "INVALID_PRICING",
      `Pricing for "${modelName}": outputCentsPerMillion must be a non-negative finite number.`,
    );
  }
  let resolvedCached = inputCentsPerMillion;
  if (cachedInputCentsPerMillion !== undefined) {
    if (
      typeof cachedInputCentsPerMillion !== "number"
      || !Number.isFinite(cachedInputCentsPerMillion)
      || cachedInputCentsPerMillion < 0
    ) {
      throw new ModelCostAuditError(
        "INVALID_PRICING",
        `Pricing for "${modelName}": cachedInputCentsPerMillion must be a non-negative finite number when provided.`,
      );
    }
    if (cachedInputCentsPerMillion > inputCentsPerMillion) {
      throw new ModelCostAuditError(
        "INVALID_PRICING",
        `Pricing for "${modelName}": cachedInputCentsPerMillion (${cachedInputCentsPerMillion}) cannot exceed inputCentsPerMillion (${inputCentsPerMillion}).`,
      );
    }
    resolvedCached = cachedInputCentsPerMillion;
  }
  return Object.freeze({
    inputCentsPerMillion,
    cachedInputCentsPerMillion: resolvedCached,
    outputCentsPerMillion,
  });
}

export function parsePricingTable(rawInput) {
  let parsed = rawInput;
  if (typeof rawInput === "string") {
    const cleaned = rawInput.replace(/^\uFEFF/, "").trim();
    if (cleaned.length === 0) {
      throw new ModelCostAuditError("INVALID_PRICING", "Pricing JSON file is empty.");
    }
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      throw new ModelCostAuditError("INVALID_PRICING", "Pricing file is not valid JSON.");
    }
  }
  if (!isPlainObject(parsed)) {
    throw new ModelCostAuditError(
      "INVALID_PRICING",
      "Pricing table must be a JSON object mapping model names to rate objects.",
    );
  }
  const table = Object.create(null);
  for (const [rawKey, rawRate] of Object.entries(parsed)) {
    const key = rawKey.trim();
    if (key !== rawKey || key.length === 0 || FORBIDDEN_KEYS.has(key)) {
      throw new ModelCostAuditError(
        "INVALID_PRICING",
        `Invalid model key in pricing table: "${rawKey}".`,
      );
    }
    table[key] = validatePricingRate(key, rawRate);
  }
  return table;
}

export function mergeModelPricing(customPricing = null) {
  const merged = Object.create(null);
  for (const [model, rate] of Object.entries(DEFAULT_MODEL_PRICING)) {
    merged[model] = validatePricingRate(model, rate);
  }
  if (customPricing !== null && customPricing !== undefined) {
    const validatedCustom = parsePricingTable(customPricing);
    for (const [model, rate] of Object.entries(validatedCustom)) {
      merged[model] = rate;
    }
  }
  return merged;
}

function getPricingForModel(pricingTable, model) {
  if (!pricingTable || FORBIDDEN_KEYS.has(model)) return null;
  return Object.prototype.hasOwnProperty.call(pricingTable, model) ? pricingTable[model] : null;
}

export function computeTokenCostCents(inputTokens, cachedInputTokens, outputTokens, rates) {
  const uncachedInput = inputTokens - cachedInputTokens;
  const cachedRate = rates.cachedInputCentsPerMillion ?? rates.inputCentsPerMillion;
  return (
    uncachedInput * rates.inputCentsPerMillion
    + cachedInputTokens * cachedRate
    + outputTokens * rates.outputCentsPerMillion
  ) / 1_000_000;
}

export function validateCostRecord(rawRecord, index) {
  if (!isPlainObject(rawRecord)) {
    throw new ModelCostAuditError(
      "INVALID_RECORD",
      `Record #${index}: expected a JSON object.`,
    );
  }

  if (typeof rawRecord.task !== "string" || rawRecord.task.trim().length === 0) {
    throw new ModelCostAuditError(
      "INVALID_RECORD",
      `Record #${index}: field "task" must be a non-empty string.`,
    );
  }
  const task = rawRecord.task.trim();

  if (typeof rawRecord.model !== "string" || rawRecord.model.trim().length === 0) {
    throw new ModelCostAuditError(
      "INVALID_RECORD",
      `Record #${index}: field "model" must be a non-empty string.`,
    );
  }
  const model = rawRecord.model.trim();

  const { inputTokens, outputTokens } = rawRecord;
  if (typeof inputTokens !== "number" || !Number.isSafeInteger(inputTokens) || inputTokens < 0) {
    throw new ModelCostAuditError(
      "INVALID_RECORD",
      `Record #${index}: field "inputTokens" must be a non-negative safe integer.`,
    );
  }
  if (typeof outputTokens !== "number" || !Number.isSafeInteger(outputTokens) || outputTokens < 0) {
    throw new ModelCostAuditError(
      "INVALID_RECORD",
      `Record #${index}: field "outputTokens" must be a non-negative safe integer.`,
    );
  }

  let cachedInputTokens = 0;
  if (rawRecord.cachedInputTokens !== undefined && rawRecord.cachedInputTokens !== null) {
    if (
      typeof rawRecord.cachedInputTokens !== "number"
      || !Number.isSafeInteger(rawRecord.cachedInputTokens)
      || rawRecord.cachedInputTokens < 0
    ) {
      throw new ModelCostAuditError(
        "INVALID_RECORD",
        `Record #${index}: field "cachedInputTokens" must be a non-negative safe integer.`,
      );
    }
    cachedInputTokens = rawRecord.cachedInputTokens;
  }
  if (cachedInputTokens > inputTokens) {
    throw new ModelCostAuditError(
      "INVALID_RECORD",
      `Record #${index}: field "cachedInputTokens" (${cachedInputTokens}) cannot exceed "inputTokens" (${inputTokens}).`,
    );
  }

  const { latencyMs } = rawRecord;
  if (
    typeof latencyMs !== "number"
    || !Number.isFinite(latencyMs)
    || latencyMs < 0
    || latencyMs > MAX_LATENCY_MS
  ) {
    throw new ModelCostAuditError(
      "INVALID_RECORD",
      `Record #${index}: field "latencyMs" must be a finite number between 0 and ${MAX_LATENCY_MS}.`,
    );
  }

  const { status } = rawRecord;
  if (typeof status !== "string" || !VALID_STATUSES.has(status)) {
    throw new ModelCostAuditError(
      "INVALID_RECORD",
      `Record #${index}: field "status" must be one of ${[...VALID_STATUSES].join(", ")}.`,
    );
  }

  let retryCount = 0;
  if (rawRecord.retryCount !== undefined && rawRecord.retryCount !== null) {
    if (
      typeof rawRecord.retryCount !== "number"
      || !Number.isSafeInteger(rawRecord.retryCount)
      || rawRecord.retryCount < 0
    ) {
      throw new ModelCostAuditError(
        "INVALID_RECORD",
        `Record #${index}: field "retryCount" must be a non-negative safe integer.`,
      );
    }
    retryCount = rawRecord.retryCount;
  }

  let isRetry = false;
  if (rawRecord.isRetry !== undefined && rawRecord.isRetry !== null) {
    if (typeof rawRecord.isRetry !== "boolean") {
      throw new ModelCostAuditError(
        "INVALID_RECORD",
        `Record #${index}: field "isRetry" must be a boolean.`,
      );
    }
    isRetry = rawRecord.isRetry;
  }

  let costCents = null;
  if (rawRecord.costCents !== undefined && rawRecord.costCents !== null) {
    if (
      typeof rawRecord.costCents !== "number"
      || !Number.isFinite(rawRecord.costCents)
      || rawRecord.costCents < 0
    ) {
      throw new ModelCostAuditError(
        "INVALID_RECORD",
        `Record #${index}: field "costCents" must be a non-negative finite number.`,
      );
    }
    costCents = rawRecord.costCents;
  }

  let learnerId = null;
  if (rawRecord.learnerId !== undefined && rawRecord.learnerId !== null) {
    if (typeof rawRecord.learnerId !== "string" || rawRecord.learnerId.trim().length === 0) {
      throw new ModelCostAuditError(
        "INVALID_RECORD",
        `Record #${index}: field "learnerId" must be a non-empty string when provided.`,
      );
    }
    learnerId = rawRecord.learnerId.trim();
  }

  let resolvedDay = null;
  for (const fieldName of ["day", "timestamp", "occurredAt"]) {
    const rawDate = rawRecord[fieldName];
    if (rawDate !== undefined && rawDate !== null) {
      const parsedDay = parseStrictUtcDay(rawDate, index, fieldName);
      if (resolvedDay === null) {
        resolvedDay = parsedDay;
      }
    }
  }

  return {
    task,
    knownTask: KNOWN_MODEL_TASKS.has(task),
    model,
    inputTokens,
    cachedInputTokens,
    outputTokens,
    latencyMs,
    status,
    retryCount,
    isRetry,
    costCents,
    learnerId,
    day: resolvedDay,
  };
}

export function parseCostRecords(rawText) {
  if (typeof rawText !== "string") {
    throw new ModelCostAuditError("INVALID_INPUT", "Input content must be a UTF-8 string.");
  }
  if (Buffer.byteLength(rawText, "utf8") > MAX_INPUT_BYTES) {
    throw new ModelCostAuditError(
      "INPUT_TOO_LARGE",
      `Input exceeds maximum allowed size of ${MAX_INPUT_BYTES} bytes (20 MiB).`,
    );
  }
  const trimmed = rawText.replace(/^\uFEFF/, "").trim();
  if (trimmed.length === 0) {
    return [];
  }

  let rawItems;
  if (trimmed.startsWith("[")) {
    try {
      rawItems = JSON.parse(trimmed);
    } catch {
      throw new ModelCostAuditError("INVALID_JSON", "Input is not a valid JSON array.");
    }
    if (!Array.isArray(rawItems)) {
      throw new ModelCostAuditError("INVALID_JSON", "JSON input root must be an array of call records.");
    }
    if (rawItems.length > MAX_RECORDS) {
      throw new ModelCostAuditError(
        "TOO_MANY_RECORDS",
        `Input contains ${rawItems.length} records, exceeding the ${MAX_RECORDS} record limit.`,
      );
    }
  } else {
    const lines = trimmed.split(/\r?\n/);
    rawItems = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (line.length === 0) continue;
      if (rawItems.length >= MAX_RECORDS) {
        throw new ModelCostAuditError(
          "TOO_MANY_RECORDS",
          `Input exceeds the ${MAX_RECORDS} record limit.`,
        );
      }
      let parsedLine;
      try {
        parsedLine = JSON.parse(line);
      } catch {
        throw new ModelCostAuditError(
          "INVALID_NDJSON",
          `Malformed JSON on NDJSON line ${i + 1}.`,
        );
      }
      if (!isPlainObject(parsedLine)) {
        throw new ModelCostAuditError(
          "INVALID_NDJSON",
          `NDJSON line ${i + 1} must be a JSON object.`,
        );
      }
      rawItems.push(parsedLine);
    }
  }

  return rawItems.map((item, idx) => validateCostRecord(item, idx));
}

/**
 * Deterministic synthetic dataset exercising Opening tasks, multiple learners/days,
 * prompt cache hits, retries, failures, and budget exceedance.
 * NEVER represents production billing data.
 */
export function createDemoCostDataset() {
  return [
    // Day 1: 2026-11-18 — Learner 01 (heavy study day exceeding 50c budget)
    {
      task: "materials.recognize-page",
      model: "gpt-6-luna",
      inputTokens: 18_000,
      cachedInputTokens: 0,
      outputTokens: 2_400,
      latencyMs: 2_450,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-01",
      day: "2026-11-18",
    },
    {
      task: "knowledge.extract",
      model: "gpt-6.2-sol",
      inputTokens: 96_000,
      cachedInputTokens: 24_000,
      outputTokens: 8_200,
      latencyMs: 6_800,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-01",
      day: "2026-11-18",
    },
    {
      task: "teaching.compile",
      model: "gpt-6.2-sol",
      inputTokens: 110_000,
      cachedInputTokens: 48_000,
      outputTokens: 14_000,
      latencyMs: 9_200,
      status: "timeout",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-01",
      day: "2026-11-18",
    },
    {
      task: "teaching.compile",
      model: "gpt-6.2-sol",
      inputTokens: 110_000,
      cachedInputTokens: 82_000,
      outputTokens: 16_500,
      latencyMs: 7_450,
      status: "ok",
      retryCount: 1,
      isRetry: true,
      learnerId: "demo-learner-01",
      day: "2026-11-18",
    },
    {
      task: "tutor.explain",
      model: "gpt-6.2-sol",
      inputTokens: 42_000,
      cachedInputTokens: 28_000,
      outputTokens: 5_400,
      latencyMs: 3_120,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-01",
      day: "2026-11-18",
    },
    {
      task: "tutor.hint",
      model: "gpt-6.2-sol",
      inputTokens: 38_000,
      cachedInputTokens: 30_000,
      outputTokens: 2_600,
      latencyMs: 1_540,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-01",
      day: "2026-11-18",
    },
    {
      task: "tutor.listen",
      model: "gpt-6.2-sol",
      inputTokens: 34_000,
      cachedInputTokens: 26_000,
      outputTokens: 1_800,
      latencyMs: 1_120,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-01",
      day: "2026-11-18",
    },
    {
      task: "practice.grade-text",
      model: "gpt-6.2-sol",
      inputTokens: 46_000,
      cachedInputTokens: 24_000,
      outputTokens: 6_000,
      latencyMs: 2_980,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-01",
      day: "2026-11-18",
    },
    // Day 1: 2026-11-18 — Learner 02 (light study day well under budget)
    {
      task: "tutor.listen",
      model: "gpt-6.2-sol",
      inputTokens: 22_000,
      cachedInputTokens: 14_000,
      outputTokens: 1_200,
      latencyMs: 980,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-02",
      day: "2026-11-18",
    },
    {
      task: "tutor.hint",
      model: "gpt-6.2-sol",
      inputTokens: 25_000,
      cachedInputTokens: 18_000,
      outputTokens: 1_600,
      latencyMs: 1_260,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-02",
      day: "2026-11-18",
    },
    {
      task: "practice.grade-photo",
      model: "gpt-6-luna",
      inputTokens: 20_000,
      cachedInputTokens: 6_000,
      outputTokens: 2_800,
      latencyMs: 2_890,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-02",
      day: "2026-11-18",
    },
    // Day 2: 2026-11-19 — Learner 02 (moderate study day)
    {
      task: "materials.recognize-page",
      model: "gpt-6-luna",
      inputTokens: 16_000,
      cachedInputTokens: 4_000,
      outputTokens: 2_100,
      latencyMs: 2_310,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-02",
      day: "2026-11-19",
    },
    {
      task: "tutor.explain",
      model: "gpt-6.2-sol",
      inputTokens: 32_000,
      cachedInputTokens: 20_000,
      outputTokens: 4_200,
      latencyMs: 2_760,
      status: "rate_limited",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-02",
      day: "2026-11-19",
    },
    {
      task: "tutor.explain",
      model: "gpt-6.2-sol",
      inputTokens: 32_000,
      cachedInputTokens: 26_000,
      outputTokens: 4_300,
      latencyMs: 2_640,
      status: "ok",
      retryCount: 1,
      isRetry: true,
      learnerId: "demo-learner-02",
      day: "2026-11-19",
    },
    {
      task: "practice.grade-text",
      model: "gpt-6.2-sol",
      inputTokens: 28_000,
      cachedInputTokens: 16_000,
      outputTokens: 3_500,
      latencyMs: 2_150,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-02",
      day: "2026-11-19",
    },
    // Day 2: 2026-11-19 — Learner 03 (efficient session)
    {
      task: "tutor.listen",
      model: "glm-5.3",
      inputTokens: 19_000,
      cachedInputTokens: 12_000,
      outputTokens: 1_100,
      latencyMs: 840,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-03",
      day: "2026-11-19",
    },
    {
      task: "tutor.hint",
      model: "glm-5.3",
      inputTokens: 21_000,
      cachedInputTokens: 15_000,
      outputTokens: 1_500,
      latencyMs: 1_050,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-03",
      day: "2026-11-19",
    },
    {
      task: "practice.grade-text",
      model: "gpt-6.2-sol",
      inputTokens: 26_000,
      cachedInputTokens: 14_000,
      outputTokens: 3_100,
      latencyMs: 2_040,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-03",
      day: "2026-11-19",
    },
    // Day 3: 2026-11-20 — Learner 03
    {
      task: "practice.grade-photo",
      model: "gpt-6-luna",
      inputTokens: 22_000,
      cachedInputTokens: 8_000,
      outputTokens: 3_000,
      latencyMs: 3_100,
      status: "error",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-03",
      day: "2026-11-20",
    },
    {
      task: "practice.grade-photo",
      model: "gpt-6-luna",
      inputTokens: 22_000,
      cachedInputTokens: 16_000,
      outputTokens: 3_100,
      latencyMs: 2_720,
      status: "ok",
      retryCount: 1,
      isRetry: true,
      learnerId: "demo-learner-03",
      day: "2026-11-20",
    },
    {
      task: "tutor.hint",
      model: "gpt-6.2-sol",
      inputTokens: 24_000,
      cachedInputTokens: 18_000,
      outputTokens: 1_900,
      latencyMs: 1_390,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-03",
      day: "2026-11-20",
    },
    // Day 3: 2026-11-20 — Learner 04
    {
      task: "teaching.compile",
      model: "gpt-6.2-sol",
      inputTokens: 64_000,
      cachedInputTokens: 32_000,
      outputTokens: 9_600,
      latencyMs: 6_150,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-04",
      day: "2026-11-20",
    },
    {
      task: "tutor.explain",
      model: "gpt-6.2-sol",
      inputTokens: 30_000,
      cachedInputTokens: 21_000,
      outputTokens: 3_800,
      latencyMs: 2_490,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      learnerId: "demo-learner-04",
      day: "2026-11-20",
    },
    // Background course-level call without learnerId (explicitly unattributed)
    {
      task: "knowledge.extract",
      model: "deepseek-chat",
      inputTokens: 54_000,
      cachedInputTokens: 18_000,
      outputTokens: 5_200,
      latencyMs: 4_120,
      status: "ok",
      retryCount: 0,
      isRetry: false,
      day: "2026-11-20",
    },
  ];
}

function createBucket(extra) {
  return {
    ...extra,
    calls: 0,
    okCalls: 0,
    failedCalls: 0,
    retryCallCount: 0,
    totalRetries: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    totalCostCentsRaw: 0,
    cacheSavingsCentsRaw: 0,
    latencies: [],
  };
}

function finalizeBucket(bucket, totalCostCentsRaw, keyField) {
  const sortedLatencies = bucket.latencies.slice().sort((a, b) => a - b);
  return {
    [keyField]: bucket[keyField],
    ...(keyField === "task" ? { knownTask: bucket.knownTask } : {}),
    calls: bucket.calls,
    okCalls: bucket.okCalls,
    failedCalls: bucket.failedCalls,
    errorRate: bucket.calls > 0 ? roundMetric(bucket.failedCalls / bucket.calls, 6) : null,
    retryCallCount: bucket.retryCallCount,
    totalRetries: bucket.totalRetries,
    inputTokens: bucket.inputTokens,
    cachedInputTokens: bucket.cachedInputTokens,
    promptCacheHitRate: bucket.inputTokens > 0
      ? roundMetric(bucket.cachedInputTokens / bucket.inputTokens, 6)
      : null,
    outputTokens: bucket.outputTokens,
    totalCostCents: roundMetric(bucket.totalCostCentsRaw, 6),
    costShare: totalCostCentsRaw > 0
      ? roundMetric(bucket.totalCostCentsRaw / totalCostCentsRaw, 6)
      : null,
    cacheSavingsCents: roundMetric(bucket.cacheSavingsCentsRaw, 6),
    latencyMs: {
      p50: roundMetric(nearestRankPercentile(sortedLatencies, 50), 6),
      p95: roundMetric(nearestRankPercentile(sortedLatencies, 95), 6),
    },
  };
}

export function auditModelCosts(rawRecords, options = {}) {
  if (!Array.isArray(rawRecords)) {
    throw new ModelCostAuditError("INVALID_INPUT", "Records input must be an array.");
  }
  if (rawRecords.length > MAX_RECORDS) {
    throw new ModelCostAuditError(
      "TOO_MANY_RECORDS",
      `Record count (${rawRecords.length}) exceeds the ${MAX_RECORDS} limit.`,
    );
  }

  const demo = Boolean(options.demo);
  const dailyBudgetCents = options.dailyBudgetCents ?? DEFAULT_DAILY_BUDGET_CENTS;
  if (typeof dailyBudgetCents !== "number" || !Number.isFinite(dailyBudgetCents) || dailyBudgetCents <= 0) {
    throw new ModelCostAuditError(
      "INVALID_CONFIG",
      "dailyBudgetCents must be a positive finite number.",
    );
  }

  const pricing = mergeModelPricing(options.pricing ?? null);

  const hasFastTierTasks = options.fastTierTasks !== undefined && options.fastTierTasks !== null;
  const hasFastTierModel = options.fastTierModel !== undefined && options.fastTierModel !== null;
  if (hasFastTierTasks !== hasFastTierModel) {
    throw new ModelCostAuditError(
      "INVALID_CONFIG",
      "Both fastTierTasks and fastTierModel must be provided together.",
    );
  }

  let fastTierTaskList = null;
  let fastTierTaskSet = null;
  let fastTierModelName = null;
  let fastTierPricing = null;
  if (hasFastTierTasks && hasFastTierModel) {
    if (!Array.isArray(options.fastTierTasks)) {
      throw new ModelCostAuditError("INVALID_CONFIG", "fastTierTasks must be an array of task names.");
    }
    const deduped = [];
    const seen = new Set();
    for (const rawTask of options.fastTierTasks) {
      if (typeof rawTask !== "string" || rawTask.trim().length === 0) {
        throw new ModelCostAuditError("INVALID_CONFIG", "Each fastTierTasks entry must be a non-empty string.");
      }
      const trimmed = rawTask.trim();
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        deduped.push(trimmed);
      }
    }
    if (deduped.length === 0) {
      throw new ModelCostAuditError("INVALID_CONFIG", "fastTierTasks must contain at least one task name.");
    }
    if (typeof options.fastTierModel !== "string" || options.fastTierModel.trim().length === 0) {
      throw new ModelCostAuditError("INVALID_CONFIG", "fastTierModel must be a non-empty model name.");
    }
    fastTierModelName = options.fastTierModel.trim();
    fastTierPricing = getPricingForModel(pricing, fastTierModelName);
    if (!fastTierPricing) {
      throw new ModelCostAuditError(
        "UNPRICED_FAST_TIER_MODEL",
        `Fast-tier model "${fastTierModelName}" is missing from the pricing table. Add it via --pricing.`,
      );
    }
    fastTierTaskList = deduped;
    fastTierTaskSet = seen;
  }

  const validatedRecords = rawRecords.map((record, index) => validateCostRecord(record, index));

  // Fail closed if any record omits costCents and lacks pricing rates.
  const unpricedModels = new Set();
  for (const record of validatedRecords) {
    if (record.costCents === null && !getPricingForModel(pricing, record.model)) {
      unpricedModels.add(record.model);
    }
  }
  if (unpricedModels.size > 0) {
    const missing = [...unpricedModels].sort(compareStrings);
    throw new ModelCostAuditError(
      "UNPRICED_MODEL",
      `Missing pricing rates for model(s) with omitted costCents: ${missing.join(", ")}. Supply rates via --pricing.`,
    );
  }

  let okCalls = 0;
  let failedCalls = 0;
  let unknownTaskCalls = 0;
  let retryCallCount = 0;
  let totalRetries = 0;
  let retryCostCentsRaw = 0;
  let totalInputTokens = 0;
  let totalCachedInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCostCentsRaw = 0;
  let totalCacheSavingsCentsRaw = 0;
  let cacheSavingsUnpricedCalls = 0;
  let latencySum = 0;

  const allLatencies = [];
  const allCosts = [];
  const byTaskMap = new Map();
  const byModelMap = new Map();
  const learnerDayMap = new Map();
  let attributedCalls = 0;
  let unattributedCalls = 0;

  let fastTierAffectedCalls = 0;
  let fastTierCurrentCostRaw = 0;
  let fastTierProjectedCostRaw = 0;

  for (const record of validatedRecords) {
    const rates = getPricingForModel(pricing, record.model);
    const resolvedCostCents = record.costCents !== null
      ? record.costCents
      : computeTokenCostCents(record.inputTokens, record.cachedInputTokens, record.outputTokens, rates);

    let cacheSavingsCents = 0;
    if (rates) {
      const cachedRate = rates.cachedInputCentsPerMillion ?? rates.inputCentsPerMillion;
      cacheSavingsCents = (record.cachedInputTokens * (rates.inputCentsPerMillion - cachedRate)) / 1_000_000;
    } else if (record.costCents !== null) {
      cacheSavingsUnpricedCalls += 1;
    }

    if (record.status === "ok") {
      okCalls += 1;
    } else {
      failedCalls += 1;
    }
    if (!record.knownTask) {
      unknownTaskCalls += 1;
    }
    if (record.isRetry) {
      retryCallCount += 1;
      retryCostCentsRaw += resolvedCostCents;
    }
    totalRetries += record.retryCount;
    totalInputTokens += record.inputTokens;
    totalCachedInputTokens += record.cachedInputTokens;
    totalOutputTokens += record.outputTokens;
    totalCostCentsRaw += resolvedCostCents;
    totalCacheSavingsCentsRaw += cacheSavingsCents;
    latencySum += record.latencyMs;

    allLatencies.push(record.latencyMs);
    allCosts.push(resolvedCostCents);

    let taskBucket = byTaskMap.get(record.task);
    if (!taskBucket) {
      taskBucket = createBucket({ task: record.task, knownTask: record.knownTask });
      byTaskMap.set(record.task, taskBucket);
    }
    taskBucket.calls += 1;
    if (record.status === "ok") taskBucket.okCalls += 1;
    else taskBucket.failedCalls += 1;
    if (record.isRetry) taskBucket.retryCallCount += 1;
    taskBucket.totalRetries += record.retryCount;
    taskBucket.inputTokens += record.inputTokens;
    taskBucket.cachedInputTokens += record.cachedInputTokens;
    taskBucket.outputTokens += record.outputTokens;
    taskBucket.totalCostCentsRaw += resolvedCostCents;
    taskBucket.cacheSavingsCentsRaw += cacheSavingsCents;
    taskBucket.latencies.push(record.latencyMs);

    let modelBucket = byModelMap.get(record.model);
    if (!modelBucket) {
      modelBucket = createBucket({ model: record.model });
      byModelMap.set(record.model, modelBucket);
    }
    modelBucket.calls += 1;
    if (record.status === "ok") modelBucket.okCalls += 1;
    else modelBucket.failedCalls += 1;
    if (record.isRetry) modelBucket.retryCallCount += 1;
    modelBucket.totalRetries += record.retryCount;
    modelBucket.inputTokens += record.inputTokens;
    modelBucket.cachedInputTokens += record.cachedInputTokens;
    modelBucket.outputTokens += record.outputTokens;
    modelBucket.totalCostCentsRaw += resolvedCostCents;
    modelBucket.cacheSavingsCentsRaw += cacheSavingsCents;
    modelBucket.latencies.push(record.latencyMs);

    // Internal-only (learnerId, day) aggregation — raw learnerId is NEVER emitted.
    if (record.learnerId !== null && record.day !== null) {
      const pairKey = `${record.learnerId}\0${record.day}`;
      const existing = learnerDayMap.get(pairKey) ?? 0;
      learnerDayMap.set(pairKey, existing + resolvedCostCents);
      attributedCalls += 1;
    } else {
      unattributedCalls += 1;
    }

    if (fastTierTaskSet && fastTierTaskSet.has(record.task) && record.model !== fastTierModelName) {
      fastTierAffectedCalls += 1;
      fastTierCurrentCostRaw += resolvedCostCents;
      fastTierProjectedCostRaw += computeTokenCostCents(
        record.inputTokens,
        record.cachedInputTokens,
        record.outputTokens,
        fastTierPricing,
      );
    }
  }

  const totalCalls = validatedRecords.length;
  const sortedLatencies = allLatencies.slice().sort((a, b) => a - b);
  const sortedCosts = allCosts.slice().sort((a, b) => a - b);

  const byTask = [...byTaskMap.values()]
    .sort((a, b) => (b.totalCostCentsRaw - a.totalCostCentsRaw) || compareStrings(a.task, b.task))
    .map((bucket) => finalizeBucket(bucket, totalCostCentsRaw, "task"));

  const byModel = [...byModelMap.values()]
    .sort((a, b) => (b.totalCostCentsRaw - a.totalCostCentsRaw) || compareStrings(a.model, b.model))
    .map((bucket) => finalizeBucket(bucket, totalCostCentsRaw, "model"));

  const attributedLearnerDays = learnerDayMap.size;
  let costCentsPerLearnerDay = null;
  let callsPerLearnerDayMean = null;
  let exceedingBudgetCount = 0;
  let exceedingBudgetRate = null;

  if (attributedLearnerDays > 0) {
    const learnerDayCosts = [...learnerDayMap.values()].sort((a, b) => a - b);
    const roundedDailyBudgetCents = roundMetric(dailyBudgetCents, 6);
    let learnerDayCostSum = 0;
    for (const cost of learnerDayCosts) {
      learnerDayCostSum += cost;
      if (roundMetric(cost, 6) > roundedDailyBudgetCents) {
        exceedingBudgetCount += 1;
      }
    }
    costCentsPerLearnerDay = {
      mean: roundMetric(learnerDayCostSum / attributedLearnerDays, 6),
      p50: roundMetric(nearestRankPercentile(learnerDayCosts, 50), 6),
      p95: roundMetric(nearestRankPercentile(learnerDayCosts, 95), 6),
      max: roundMetric(learnerDayCosts[learnerDayCosts.length - 1], 6),
    };
    callsPerLearnerDayMean = roundMetric(attributedCalls / attributedLearnerDays, 6);
    exceedingBudgetRate = roundMetric(exceedingBudgetCount / attributedLearnerDays, 6);
  }

  let fastTierProjection = null;
  if (fastTierTaskList && fastTierModelName) {
    const estimatedSavingsRaw = fastTierCurrentCostRaw - fastTierProjectedCostRaw;
    fastTierProjection = {
      targetModel: fastTierModelName,
      tasks: fastTierTaskList,
      affectedCalls: fastTierAffectedCalls,
      currentCostCents: roundMetric(fastTierCurrentCostRaw, 6),
      projectedCostCents: roundMetric(fastTierProjectedCostRaw, 6),
      estimatedSavingsCents: roundMetric(estimatedSavingsRaw, 6),
      estimatedSavingsRate: fastTierCurrentCostRaw > 0
        ? roundMetric(estimatedSavingsRaw / fastTierCurrentCostRaw, 6)
        : null,
      caveat:
        "Token-preserving projection only: assumes unchanged input, cached, and output token counts on the fast-tier model; subject to task quality calibration before rollout.",
    };
  }

  return {
    schemaVersion: 1,
    summary: {
      demo,
      totalCalls,
      okCalls,
      failedCalls,
      errorRate: totalCalls > 0 ? roundMetric(failedCalls / totalCalls, 6) : null,
      unknownTaskCalls,
      retryCallCount,
      totalRetries,
      retryCostCents: roundMetric(retryCostCentsRaw, 6),
      retryCostShare: totalCostCentsRaw > 0
        ? roundMetric(retryCostCentsRaw / totalCostCentsRaw, 6)
        : null,
      totalInputTokens,
      totalCachedInputTokens,
      totalOutputTokens,
      promptCacheHitRate: totalInputTokens > 0
        ? roundMetric(totalCachedInputTokens / totalInputTokens, 6)
        : null,
      totalCostCents: roundMetric(totalCostCentsRaw, 6),
      totalCostUsd: roundMetric(totalCostCentsRaw / 100, 6),
      totalCacheSavingsCents: roundMetric(totalCacheSavingsCentsRaw, 6),
      cacheSavingsUnpricedCalls,
      latencyMs: totalCalls > 0
        ? {
          p50: roundMetric(nearestRankPercentile(sortedLatencies, 50), 6),
          p95: roundMetric(nearestRankPercentile(sortedLatencies, 95), 6),
          p99: roundMetric(nearestRankPercentile(sortedLatencies, 99), 6),
          max: roundMetric(sortedLatencies[sortedLatencies.length - 1], 6),
          mean: roundMetric(latencySum / totalCalls, 6),
        }
        : { p50: null, p95: null, p99: null, max: null, mean: null },
      costCentsPerCall: totalCalls > 0
        ? {
          p50: roundMetric(nearestRankPercentile(sortedCosts, 50), 6),
          p95: roundMetric(nearestRankPercentile(sortedCosts, 95), 6),
          mean: roundMetric(totalCostCentsRaw / totalCalls, 6),
        }
        : { p50: null, p95: null, mean: null },
    },
    learnerDays: {
      attributedLearnerDays,
      attributedCalls,
      unattributedCalls,
      dailyBudgetCents,
      costCentsPerLearnerDay,
      callsPerLearnerDayMean,
      exceedingBudgetCount,
      exceedingBudgetRate,
    },
    byTask,
    byModel,
    fastTierProjection,
  };
}

function escapeMarkdownCell(value) {
  return String(value)
    .replaceAll("\\", "\\\\")
    .replaceAll("|", "\\|")
    .replaceAll("\r", " ")
    .replaceAll("\n", " ");
}

function formatPercent(ratio) {
  if (ratio === null || ratio === undefined) return "N/A";
  return `${(ratio * 100).toFixed(2)}%`;
}

function formatCents(cents) {
  if (cents === null || cents === undefined) return "N/A";
  return `${cents.toFixed(4)}¢`;
}

function formatUsd(usd) {
  if (usd === null || usd === undefined) return "N/A";
  return `$${usd.toFixed(4)}`;
}

function formatMs(ms) {
  if (ms === null || ms === undefined) return "N/A";
  return `${Math.round(ms)} ms`;
}

function formatInt(n) {
  return Number(n).toLocaleString("en-US");
}

export function formatModelCostMarkdown(report) {
  const { summary, learnerDays, byTask, byModel, fastTierProjection } = report;
  const lines = [];

  if (summary.demo) {
    lines.push(`> **${DEMO_BANNER}**`, "");
  }

  lines.push(
    "# Model Cost & Task-Tier Budget Audit",
    "",
    "## Summary",
    "",
    "| Metric | Value |",
    "| --- | ---: |",
    `| Total calls | ${formatInt(summary.totalCalls)} |`,
    `| OK / Failed calls | ${formatInt(summary.okCalls)} / ${formatInt(summary.failedCalls)} (${formatPercent(summary.errorRate)} error rate) |`,
    `| Unknown task calls | ${formatInt(summary.unknownTaskCalls)} |`,
    `| Retry calls / Total retries | ${formatInt(summary.retryCallCount)} / ${formatInt(summary.totalRetries)} |`,
    `| Retry cost (share) | ${formatCents(summary.retryCostCents)} (${formatPercent(summary.retryCostShare)}) |`,
    `| Input / Cached / Output tokens | ${formatInt(summary.totalInputTokens)} / ${formatInt(summary.totalCachedInputTokens)} / ${formatInt(summary.totalOutputTokens)} |`,
    `| Prompt cache hit rate | ${formatPercent(summary.promptCacheHitRate)} |`,
    `| Total cost | ${formatCents(summary.totalCostCents)} (${formatUsd(summary.totalCostUsd)}) |`,
    `| Estimated cache savings | ${formatCents(summary.totalCacheSavingsCents)}${summary.cacheSavingsUnpricedCalls > 0 ? ` (${formatInt(summary.cacheSavingsUnpricedCalls)} unpriced explicit-cost call(s) excluded)` : ""} |`,
    `| Latency (P50 / P95 / P99 / Max / Mean) | ${formatMs(summary.latencyMs.p50)} / ${formatMs(summary.latencyMs.p95)} / ${formatMs(summary.latencyMs.p99)} / ${formatMs(summary.latencyMs.max)} / ${formatMs(summary.latencyMs.mean)} |`,
    `| Cost per call (P50 / P95 / Mean) | ${formatCents(summary.costCentsPerCall.p50)} / ${formatCents(summary.costCentsPerCall.p95)} / ${formatCents(summary.costCentsPerCall.mean)} |`,
    "",
    "## Learner-Day Unit Economics",
    "",
    "| Metric | Value |",
    "| --- | ---: |",
    `| Daily budget target | ${formatCents(learnerDays.dailyBudgetCents)} (${formatUsd(learnerDays.dailyBudgetCents / 100)}) |`,
    `| Attributed learner-days | ${formatInt(learnerDays.attributedLearnerDays)} |`,
    `| Attributed calls / Unattributed calls | ${formatInt(learnerDays.attributedCalls)} / ${formatInt(learnerDays.unattributedCalls)} |`,
    `| Mean calls per learner-day | ${learnerDays.callsPerLearnerDayMean === null ? "N/A" : learnerDays.callsPerLearnerDayMean.toFixed(2)} |`,
    `| Cost per learner-day (Mean / P50 / P95 / Max) | ${learnerDays.costCentsPerLearnerDay ? `${formatCents(learnerDays.costCentsPerLearnerDay.mean)} / ${formatCents(learnerDays.costCentsPerLearnerDay.p50)} / ${formatCents(learnerDays.costCentsPerLearnerDay.p95)} / ${formatCents(learnerDays.costCentsPerLearnerDay.max)}` : "N/A"} |`,
    `| Exceeding daily budget | ${formatInt(learnerDays.exceedingBudgetCount)} (${formatPercent(learnerDays.exceedingBudgetRate)}) |`,
    "",
    "## Breakdown by Task",
    "",
  );

  if (byTask.length === 0) {
    lines.push("_No model call records._");
  } else {
    lines.push(
      "| Task | Calls | Error Rate | Retries | Input Tokens | Cached Tokens | Cache Hit | Output Tokens | Cost | Share | Cache Savings | P50 / P95 Latency |",
      "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    );
    for (const row of byTask) {
      const label = row.knownTask
        ? escapeMarkdownCell(row.task)
        : `${escapeMarkdownCell(row.task)} [unknown]`;
      lines.push(
        `| ${label} | ${formatInt(row.calls)} | ${formatPercent(row.errorRate)} | ${formatInt(row.retryCallCount)}/${formatInt(row.totalRetries)} | ${formatInt(row.inputTokens)} | ${formatInt(row.cachedInputTokens)} | ${formatPercent(row.promptCacheHitRate)} | ${formatInt(row.outputTokens)} | ${formatCents(row.totalCostCents)} | ${formatPercent(row.costShare)} | ${formatCents(row.cacheSavingsCents)} | ${formatMs(row.latencyMs.p50)} / ${formatMs(row.latencyMs.p95)} |`,
      );
    }
  }

  lines.push("", "## Breakdown by Model", "");
  if (byModel.length === 0) {
    lines.push("_No model call records._");
  } else {
    lines.push(
      "| Model | Calls | Error Rate | Retries | Input Tokens | Cached Tokens | Cache Hit | Output Tokens | Cost | Share | Cache Savings | P50 / P95 Latency |",
      "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    );
    for (const row of byModel) {
      lines.push(
        `| ${escapeMarkdownCell(row.model)} | ${formatInt(row.calls)} | ${formatPercent(row.errorRate)} | ${formatInt(row.retryCallCount)}/${formatInt(row.totalRetries)} | ${formatInt(row.inputTokens)} | ${formatInt(row.cachedInputTokens)} | ${formatPercent(row.promptCacheHitRate)} | ${formatInt(row.outputTokens)} | ${formatCents(row.totalCostCents)} | ${formatPercent(row.costShare)} | ${formatCents(row.cacheSavingsCents)} | ${formatMs(row.latencyMs.p50)} / ${formatMs(row.latencyMs.p95)} |`,
      );
    }
  }

  if (fastTierProjection) {
    lines.push(
      "",
      "## Fast-Tier Routing Projection",
      "",
      "| Metric | Value |",
      "| --- | ---: |",
      `| Target fast-tier model | ${escapeMarkdownCell(fastTierProjection.targetModel)} |`,
      `| Routed tasks | ${fastTierProjection.tasks.map(escapeMarkdownCell).join(", ")} |`,
      `| Affected calls | ${formatInt(fastTierProjection.affectedCalls)} |`,
      `| Current cost (affected tasks) | ${formatCents(fastTierProjection.currentCostCents)} |`,
      `| Projected cost (fast-tier model) | ${formatCents(fastTierProjection.projectedCostCents)} |`,
      `| Estimated savings | ${formatCents(fastTierProjection.estimatedSavingsCents)} (${formatPercent(fastTierProjection.estimatedSavingsRate)}) |`,
      "",
      `> **Caveat:** ${escapeMarkdownCell(fastTierProjection.caveat)}`,
    );
  }

  return lines.join("\n").trimEnd() + "\n";
}

async function readRegularFileBounded(filePath, maxBytes, label) {
  let handle;
  try {
    handle = await open(filePath, "r");
  } catch (error) {
    throw new ModelCostAuditError(
      "INPUT_READ_FAILED",
      `Unable to open ${label} file "${filePath}": ${error && typeof error === "object" && "code" in error ? error.code : "IO_ERROR"}.`,
    );
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) {
      throw new ModelCostAuditError(
        "INVALID_INPUT",
        `${label} path must reference a regular file.`,
      );
    }
    if (info.size > maxBytes) {
      throw new ModelCostAuditError(
        "INPUT_TOO_LARGE",
        `${label} file exceeds maximum allowed size of ${maxBytes} bytes.`,
      );
    }
    const text = await handle.readFile("utf8");
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new ModelCostAuditError(
        "INPUT_TOO_LARGE",
        `${label} file exceeds maximum allowed size of ${maxBytes} bytes.`,
      );
    }
    return text;
  } finally {
    await handle.close();
  }
}

function normalizePathForCompare(filePath) {
  const resolved = resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

async function collectProtectedFileIdentities(protectedPaths) {
  const inodes = new Set();
  const canonicalPaths = new Set();

  for (const rawPath of protectedPaths) {
    if (!rawPath) continue;
    canonicalPaths.add(normalizePathForCompare(rawPath));
    try {
      canonicalPaths.add(normalizePathForCompare(await realpath(rawPath)));
    } catch {
      // Ignore if path cannot be resolved via realpath.
    }
    for (const statFn of [lstat, stat]) {
      try {
        const info = await statFn(rawPath, { bigint: true });
        if (info.ino !== 0n) {
          inodes.add(`${info.dev}:${info.ino}`);
        }
      } catch {
        // Ignore if stat fails.
      }
    }
  }

  return { inodes, canonicalPaths };
}

async function resolveOutputCandidatePath(outputPath) {
  const resolved = resolve(outputPath);
  try {
    const parentReal = await realpath(dirname(resolved));
    return normalizePathForCompare(resolve(parentReal, basename(resolved)));
  } catch {
    return normalizePathForCompare(resolved);
  }
}

export async function writeOutputFileSafely(outputPath, content, options = {}) {
  const force = Boolean(options.force);
  const protectedPaths = options.protectedPaths ?? [];
  const protectedIds = await collectProtectedFileIdentities(protectedPaths);

  const outputPathKey = normalizePathForCompare(outputPath);
  const outputCanonicalKey = await resolveOutputCandidatePath(outputPath);
  if (protectedIds.canonicalPaths.has(outputPathKey) || protectedIds.canonicalPaths.has(outputCanonicalKey)) {
    throw new ModelCostAuditError(
      "OUTPUT_CONFLICTS_INPUT",
      "Refusing to overwrite an --input or --pricing file.",
    );
  }

  let existingStat = null;
  try {
    existingStat = await lstat(outputPath, { bigint: true });
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) {
      throw new ModelCostAuditError(
        "OUTPUT_WRITE_FAILED",
        `Unable to inspect --output path "${outputPath}".`,
      );
    }
  }

  if (existingStat !== null) {
    if (existingStat.isSymbolicLink()) {
      throw new ModelCostAuditError(
        "OUTPUT_SYMLINK",
        "Refusing to write to a symbolic link for --output.",
      );
    }
    if (!existingStat.isFile()) {
      throw new ModelCostAuditError(
        "OUTPUT_NOT_REGULAR_FILE",
        "Refusing to write to a non-regular file for --output.",
      );
    }
    if (existingStat.ino !== 0n && protectedIds.inodes.has(`${existingStat.dev}:${existingStat.ino}`)) {
      throw new ModelCostAuditError(
        "OUTPUT_CONFLICTS_INPUT",
        "Refusing to overwrite a file sharing device/inode (hard link) with --input or --pricing.",
      );
    }
    if (!force) {
      throw new ModelCostAuditError(
        "OUTPUT_EXISTS",
        `Output file "${outputPath}" already exists. Pass --force to overwrite.`,
      );
    }
  }

  if (existingStat === null) {
    let handle;
    try {
      handle = await open(outputPath, "wx", 0o600);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "EEXIST") {
        throw new ModelCostAuditError(
          "OUTPUT_EXISTS",
          `Output file "${outputPath}" already exists. Pass --force to overwrite.`,
        );
      }
      throw new ModelCostAuditError(
        "OUTPUT_WRITE_FAILED",
        `Unable to create --output file "${outputPath}".`,
      );
    }
    try {
      await handle.writeFile(content, "utf8");
      await handle.chmod(0o600).catch(() => {});
    } finally {
      await handle.close();
    }
    return;
  }

  // Overwriting existing regular file with --force: write the complete report to a
  // sibling temporary file first, re-verify destination safety, then replace via rename
  // so a failed or interrupted write never truncates or corrupts the previous report.
  const outputDir = dirname(resolve(outputPath));
  const tempPath = resolve(
    outputDir,
    `.${basename(outputPath)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`,
  );
  let tempCreated = false;
  let handle;
  try {
    handle = await open(tempPath, "wx", 0o600);
    tempCreated = true;
    await handle.writeFile(content, "utf8");
    await handle.chmod(0o600).catch(() => {});
    await handle.close();
    handle = undefined;

    const latestDestStat = await lstat(outputPath, { bigint: true });
    if (latestDestStat.isSymbolicLink()) {
      throw new ModelCostAuditError(
        "OUTPUT_SYMLINK",
        "Refusing to write to a symbolic link for --output.",
      );
    }
    if (!latestDestStat.isFile()) {
      throw new ModelCostAuditError(
        "OUTPUT_NOT_REGULAR_FILE",
        "Refusing to write to a non-regular file for --output.",
      );
    }
    if (latestDestStat.ino !== 0n && protectedIds.inodes.has(`${latestDestStat.dev}:${latestDestStat.ino}`)) {
      throw new ModelCostAuditError(
        "OUTPUT_CONFLICTS_INPUT",
        "Refusing to overwrite a file sharing device/inode (hard link) with --input or --pricing.",
      );
    }

    await rename(tempPath, outputPath);
    tempCreated = false;
  } catch (error) {
    if (handle) {
      await handle.close().catch(() => {});
    }
    if (tempCreated) {
      await unlink(tempPath).catch(() => {});
    }
    if (error instanceof ModelCostAuditError) {
      throw error;
    }
    throw new ModelCostAuditError(
      "OUTPUT_WRITE_FAILED",
      `Unable to replace --output file "${outputPath}".`,
    );
  }
}

function formatUsage() {
  return [
    "Usage: node scripts/qa/model-cost-audit.mjs (--input <path> | --demo) [options]",
    "",
    "Options:",
    "  --input <path>                 JSON array or NDJSON call log (max 20 MiB, <= 200,000 records)",
    "  --demo                         Run on deterministic synthetic Opening dataset (flagged non-production)",
    "  --pricing <path>               JSON pricing override { model: { inputCentsPerMillion, cachedInputCentsPerMillion?, outputCentsPerMillion } }",
    "  --daily-budget-cents <number>  Learner-day budget threshold in cents (default: 50)",
    "  --fast-tier-tasks <csv>        Comma-separated tasks for what-if fast-tier routing projection",
    "  --fast-tier-model <name>       Target fast-tier model name (must exist in pricing table)",
    "  --format <json|markdown>       Output format (default: markdown)",
    "  --output <path>                Write output to file (mode 0600, refuses symlinks & input/pricing aliases)",
    "  --force                        Allow overwriting an existing regular --output file",
    "  -h, --help                     Show this usage message",
    "",
  ].join("\n");
}

function parsePositiveFiniteOption(rawValue, flagName) {
  if (typeof rawValue !== "string" || rawValue.trim().length === 0) {
    throw new ModelCostAuditError("INVALID_ARGS", `${flagName} must be a positive finite number.`);
  }
  const num = Number(rawValue.trim());
  if (!Number.isFinite(num) || num <= 0) {
    throw new ModelCostAuditError("INVALID_ARGS", `${flagName} must be a positive finite number.`);
  }
  return num;
}

export async function runModelCostAuditCli(args = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;

  try {
    let values;
    try {
      ({ values } = parseArgs({
        args,
        strict: true,
        allowPositionals: false,
        options: {
          input: { type: "string" },
          demo: { type: "boolean", default: false },
          pricing: { type: "string" },
          "daily-budget-cents": { type: "string" },
          "fast-tier-tasks": { type: "string" },
          "fast-tier-model": { type: "string" },
          format: { type: "string", default: "markdown" },
          output: { type: "string" },
          force: { type: "boolean", default: false },
          help: { type: "boolean", short: "h", default: false },
        },
      }));
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Invalid CLI arguments.";
      throw new ModelCostAuditError("INVALID_ARGS", detail);
    }

    if (values.help) {
      stdout.write(formatUsage());
      return 0;
    }

    const hasInput = values.input !== undefined;
    const isDemo = Boolean(values.demo);
    if (hasInput && isDemo) {
      throw new ModelCostAuditError("INVALID_ARGS", "--input and --demo are mutually exclusive.");
    }
    if (!hasInput && !isDemo) {
      throw new ModelCostAuditError("MISSING_INPUT", "Provide either --input <path> or --demo. Use --help for usage.");
    }
    if (hasInput && values.input.trim().length === 0) {
      throw new ModelCostAuditError("INVALID_ARGS", "--input path must be non-empty.");
    }
    if (values.pricing !== undefined && values.pricing.trim().length === 0) {
      throw new ModelCostAuditError("INVALID_ARGS", "--pricing path must be non-empty.");
    }
    if (values.output !== undefined && values.output.trim().length === 0) {
      throw new ModelCostAuditError("INVALID_ARGS", "--output path must be non-empty.");
    }

    const format = values.format;
    if (format !== "json" && format !== "markdown") {
      throw new ModelCostAuditError("INVALID_ARGS", `--format must be "json" or "markdown", received "${format}".`);
    }

    const dailyBudgetCents = values["daily-budget-cents"] !== undefined
      ? parsePositiveFiniteOption(values["daily-budget-cents"], "--daily-budget-cents")
      : DEFAULT_DAILY_BUDGET_CENTS;

    let fastTierTasks = undefined;
    let fastTierModel = undefined;
    if (values["fast-tier-tasks"] !== undefined || values["fast-tier-model"] !== undefined) {
      if (values["fast-tier-tasks"] === undefined || values["fast-tier-model"] === undefined) {
        throw new ModelCostAuditError(
          "INVALID_ARGS",
          "--fast-tier-tasks and --fast-tier-model must be specified together.",
        );
      }
      fastTierTasks = values["fast-tier-tasks"]
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
      if (fastTierTasks.length === 0) {
        throw new ModelCostAuditError(
          "INVALID_ARGS",
          "--fast-tier-tasks must specify at least one non-empty task name.",
        );
      }
      fastTierModel = values["fast-tier-model"].trim();
      if (fastTierModel.length === 0) {
        throw new ModelCostAuditError(
          "INVALID_ARGS",
          "--fast-tier-model must be a non-empty model name.",
        );
      }
    }

    let customPricing = null;
    if (values.pricing !== undefined) {
      const pricingText = await readRegularFileBounded(values.pricing, MAX_PRICING_BYTES, "Pricing");
      customPricing = parsePricingTable(pricingText);
    }

    let records;
    if (isDemo) {
      records = createDemoCostDataset();
    } else {
      const inputText = await readRegularFileBounded(values.input, MAX_INPUT_BYTES, "Input");
      records = parseCostRecords(inputText);
    }

    const report = auditModelCosts(records, {
      pricing: customPricing,
      dailyBudgetCents,
      fastTierTasks,
      fastTierModel,
      demo: isDemo,
    });

    const rendered = format === "json"
      ? JSON.stringify(report, null, 2) + "\n"
      : formatModelCostMarkdown(report);

    if (values.output !== undefined) {
      await writeOutputFileSafely(values.output, rendered, {
        force: Boolean(values.force),
        protectedPaths: [values.input, values.pricing].filter(Boolean),
      });
    } else {
      stdout.write(rendered);
    }

    return 0;
  } catch (error) {
    if (error instanceof ModelCostAuditError) {
      stderr.write(`${error.code}: ${error.message}\n`);
    } else {
      const msg = error instanceof Error ? error.message : String(error);
      stderr.write(`RUN_FAILED: ${msg}\n`);
    }
    return 1;
  }
}

async function isMainModule(importMetaUrl) {
  if (!process.argv[1]) return false;
  const entryUrl = pathToFileURL(resolve(process.argv[1])).href;
  if (entryUrl === importMetaUrl) return true;
  try {
    const [entryReal, selfReal] = await Promise.all([
      realpath(process.argv[1]),
      realpath(fileURLToPath(importMetaUrl)),
    ]);
    return entryReal === selfReal;
  } catch {
    return false;
  }
}

void isMainModule(import.meta.url).then((isMain) => {
  if (!isMain) return;
  return runModelCostAuditCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
});
