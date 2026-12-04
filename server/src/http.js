export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function positiveId(value, label) {
  const id = typeof value === "string" && /^[1-9]\d*$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(id) || id < 1 || id > 2147483647) {
    throw new HttpError(400, `Invalid ${label}.`);
  }
  return id;
}

export function requiredText(value, max, label) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new HttpError(400, `Enter a valid ${label}.`);
  }
  return value.trim();
}

export function validatePassword(password) {
  if (typeof password !== "string" || password.length < 12 ||
      Buffer.byteLength(password) > 72) {
    throw new HttpError(400, "Use a password of at least 12 characters and at most 72 bytes.");
  }
  return password;
}

export function requiredChoice(value, choices, label) {
  if (!choices.includes(value))
    throw new HttpError(400, `Choose a valid ${label}.`);
  return value;
}
