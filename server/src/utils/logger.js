const LOG_LEVELS = Object.freeze({
  silent: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
});

const SENSITIVE_KEY_PATTERN =
  /^(password|passphrase|secret|token|apikey|api_key|authorization|cookie|set-cookie|x-railcore-key|railcore_key|railcorekey|credential|private_key)$/i;

const REDACTED = "[REDACTED]";

function scrubString(value, secretValues) {
  let result = value;
  for (const secret of secretValues) {
    if (secret && result.includes(secret)) {
      result = result.split(secret).join(REDACTED);
    }
  }
  return result;
}

/**
 * Recursively redacts sensitive keys and known secret strings from log metadata.
 */
export function sanitizeForLog(value, secretValues = [], seen = new WeakSet()) {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === "string") {
    return scrubString(value, secretValues);
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (value instanceof Error) {
    const serialized = {
      name: value.name,
      message: scrubString(value.message || "", secretValues),
    };
    if (value.code !== undefined) {
      serialized.code = value.code;
    }
    if (value.statusCode !== undefined) {
      serialized.statusCode = value.statusCode;
    }
    if (value.stack) {
      serialized.stack = scrubString(value.stack, secretValues);
    }
    return serialized;
  }

  if (typeof value !== "object") {
    return String(value);
  }

  if (seen.has(value)) {
    return "[Circular]";
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForLog(item, secretValues, seen));
  }

  const sanitized = {};
  for (const [key, entryValue] of Object.entries(value)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      sanitized[key] = REDACTED;
    } else {
      sanitized[key] = sanitizeForLog(entryValue, secretValues, seen);
    }
  }
  return sanitized;
}

/**
 * Creates a structured JSON logger with level filtering and secret redaction.
 */
export function createLogger({
  level = "info",
  secretValues = [],
  stream = process.stdout,
  errorStream = process.stderr,
  baseContext = {},
} = {}) {
  const threshold = LOG_LEVELS[level] ?? LOG_LEVELS.info;
  const secrets = secretValues.filter((s) => typeof s === "string" && s.length > 0);

  function write(entryLevel, message, meta) {
    const entryPriority = LOG_LEVELS[entryLevel];
    if (entryPriority === undefined || entryPriority > threshold) {
      return;
    }

    const payload = {
      timestamp: new Date().toISOString(),
      level: entryLevel,
      message: scrubString(String(message), secrets),
      ...sanitizeForLog(baseContext, secrets),
      ...(meta && typeof meta === "object" ? sanitizeForLog(meta, secrets) : {}),
    };

    const target = entryLevel === "error" || entryLevel === "warn" ? errorStream : stream;
    target.write(`${JSON.stringify(payload)}\n`);
  }

  return Object.freeze({
    error: (message, meta) => write("error", message, meta),
    warn: (message, meta) => write("warn", message, meta),
    info: (message, meta) => write("info", message, meta),
    debug: (message, meta) => write("debug", message, meta),
    child: (context = {}) =>
      createLogger({
        level,
        secretValues: secrets,
        stream,
        errorStream,
        baseContext: { ...baseContext, ...context },
      }),
  });
}
