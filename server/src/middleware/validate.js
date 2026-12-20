import { ValidationError } from "../utils/errors.js";

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function coerceAndValidateField(location, field, rawValue, rule, errors) {
  if (rawValue === undefined || rawValue === null || rawValue === "") {
    if (rule.default !== undefined) {
      return rule.default;
    }
    if (rule.required) {
      errors.push({ location, field, message: `${field} is required` });
    }
    return undefined;
  }

  let value = rawValue;

  if (rule.type === "string") {
    if (typeof value !== "string") {
      errors.push({ location, field, message: `${field} must be a string` });
      return undefined;
    }
    if (rule.trim !== false) {
      value = value.trim();
    }
    if (rule.required && value.length === 0) {
      errors.push({ location, field, message: `${field} is required` });
      return undefined;
    }
    if (rule.uppercase) {
      value = value.toUpperCase();
    }
    if (rule.lowercase) {
      value = value.toLowerCase();
    }
    if (rule.minLength !== undefined && value.length < rule.minLength) {
      errors.push({
        location,
        field,
        message: `${field} must be at least ${rule.minLength} characters`,
      });
      return undefined;
    }
    if (rule.maxLength !== undefined && value.length > rule.maxLength) {
      errors.push({
        location,
        field,
        message: `${field} must be at most ${rule.maxLength} characters`,
      });
      return undefined;
    }
    if (rule.pattern && !rule.pattern.test(value)) {
      errors.push({
        location,
        field,
        message: rule.patternMessage || `${field} has invalid format`,
      });
      return undefined;
    }
  } else if (rule.type === "number") {
    const num = typeof value === "number" ? value : Number(value);
    if (typeof value === "boolean" || !Number.isFinite(num)) {
      errors.push({ location, field, message: `${field} must be a valid number` });
      return undefined;
    }
    if (rule.integer && !Number.isInteger(num)) {
      errors.push({ location, field, message: `${field} must be an integer` });
      return undefined;
    }
    if (rule.min !== undefined && num < rule.min) {
      errors.push({ location, field, message: `${field} must be >= ${rule.min}` });
      return undefined;
    }
    if (rule.max !== undefined && num > rule.max) {
      errors.push({ location, field, message: `${field} must be <= ${rule.max}` });
      return undefined;
    }
    value = num;
  } else if (rule.type === "boolean") {
    if (typeof value === "string") {
      if (value === "true") value = true;
      else if (value === "false") value = false;
    }
    if (typeof value !== "boolean") {
      errors.push({ location, field, message: `${field} must be a boolean` });
      return undefined;
    }
  } else if (rule.type === "isoDate") {
    if (typeof value !== "string") {
      errors.push({
        location,
        field,
        message: `${field} must be an ISO-8601 date string`,
      });
      return undefined;
    }
    value = value.trim();
    const parsed = new Date(value);
    if (!value || Number.isNaN(parsed.getTime())) {
      errors.push({
        location,
        field,
        message: `${field} must be a valid ISO-8601 timestamp`,
      });
      return undefined;
    }
  }

  if (rule.enum && !rule.enum.includes(value)) {
    errors.push({
      location,
      field,
      message: `${field} must be one of: ${rule.enum.join(", ")}`,
    });
    return undefined;
  }

  return value;
}

function validateSection(location, input, sectionSchema, errors) {
  if (!sectionSchema) {
    return input;
  }

  const fields = sectionSchema.fields || sectionSchema;
  const allowUnknown = sectionSchema.allowUnknown ?? false;

  if (!isPlainObject(input)) {
    errors.push({ location, field: location, message: `${location} must be a JSON object` });
    return {};
  }

  const validated = {};

  if (!allowUnknown) {
    for (const key of Object.keys(input)) {
      if (!Object.prototype.hasOwnProperty.call(fields, key)) {
        errors.push({
          location,
          field: key,
          message: `Unknown field '${key}' is not allowed`,
        });
      }
    }
  }

  for (const [field, rule] of Object.entries(fields)) {
    const result = coerceAndValidateField(location, field, input[field], rule, errors);
    if (result !== undefined) {
      validated[field] = result;
    }
  }

  return validated;
}

/**
 * Validates req.params, req.query, and req.body against declarative schemas
 * and stores sanitized results on req.validated.
 */
export function validateRequest(schema) {
  return function validateMiddleware(req, res, next) {
    const errors = [];
    const validated = {};

    if (schema.params) {
      validated.params = validateSection("params", req.params || {}, schema.params, errors);
    }
    if (schema.query) {
      validated.query = validateSection("query", req.query || {}, schema.query, errors);
    }
    if (schema.body) {
      validated.body = validateSection("body", req.body ?? {}, schema.body, errors);
    }

    if (errors.length > 0) {
      return next(new ValidationError("Request validation failed", errors));
    }

    req.validated = validated;
    return next();
  };
}
