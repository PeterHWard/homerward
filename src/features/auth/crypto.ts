import {
  createHmac,
  pbkdf2Sync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export const generateSalt = (): string => randomBytes(16).toString("base64");

export const encodePassword = (
  password: string,
  salt: string,
  iterations = 65536,
  keyLengthBits = 512,
): string => {
  const hash = pbkdf2Sync(
    password,
    Buffer.from(salt, "utf-8"),
    iterations,
    Math.floor(keyLengthBits / 8),
    "sha512",
  );
  return `${iterations}:${salt}:${hash.toString("base64")}`;
};

export const verifyPassword = (
  password: string,
  storedHash: string,
  saltColumn: string,
  defaultIterations = 65536,
  defaultKeyLengthBits = 512,
): boolean => {
  const parts = storedHash.split(":");
  let iterations = defaultIterations;
  let salt = saltColumn;
  let keyLengthBits = defaultKeyLengthBits;

  if (parts.length === 3) {
    const parsedIter = Number.parseInt(parts[0]!, 10);
    if (Number.isInteger(parsedIter) && parsedIter > 0) {
      iterations = parsedIter;
    }
    salt = parts[1]!;
    const decodedLen = Buffer.from(parts[2]!, "base64").length;
    if (decodedLen > 0) {
      keyLengthBits = decodedLen * 8;
    }
  }

  const candidate = encodePassword(password, salt, iterations, keyLengthBits);
  const a = Buffer.from(candidate, "utf-8");
  const b = Buffer.from(storedHash, "utf-8");
  return a.length === b.length && timingSafeEqual(a, b);
};

export const signAuthToken = (
  userId: number,
  secret: string,
  maxAgeSeconds: number,
  nowEpochSeconds = Math.floor(Date.now() / 1000),
): string => {
  const exp = nowEpochSeconds + maxAgeSeconds;
  const payload = `${userId}.${exp}`;
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
};

export const verifyAuthToken = (
  token: string,
  secret: string,
  nowEpochSeconds = Math.floor(Date.now() / 1000),
): number | null => {
  if (!secret) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [rawUserId, rawExp, sig] = parts as [string, string, string];
  const userId = Number.parseInt(rawUserId, 10);
  const exp = Number.parseInt(rawExp, 10);
  if (!Number.isInteger(userId) || userId <= 0 || !Number.isInteger(exp)) {
    return null;
  }
  if (exp < nowEpochSeconds) {
    return null;
  }

  const payload = `${rawUserId}.${rawExp}`;
  const expected = createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  const a = Buffer.from(sig, "utf-8");
  const b = Buffer.from(expected, "utf-8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null;
  }
  return userId;
};

export const parseCookies = (
  header: string | undefined,
): Record<string, string> => {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const value = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(value);
      } catch {
        result[key] = value;
      }
    }
  }
  return result;
};

export const buildAuthCookie = (params: {
  readonly name: string;
  readonly value: string;
  readonly maxAgeSeconds: number;
  readonly secure: boolean;
}): string => {
  const attrs = [
    `${params.name}=${encodeURIComponent(params.value)}`,
    "Path=/",
    `Max-Age=${params.maxAgeSeconds}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (params.secure) {
    attrs.push("Secure");
  }
  return attrs.join("; ");
};

export const buildClearAuthCookie = (params: {
  readonly name: string;
  readonly secure: boolean;
}): string =>
  buildAuthCookie({
    name: params.name,
    value: "",
    maxAgeSeconds: 0,
    secure: params.secure,
  });

export const sanitizeNextPath = (raw: string | null | undefined): string => {
  const trimmed = raw?.trim() ?? "";
  if (
    trimmed.startsWith("/") &&
    !trimmed.startsWith("//") &&
    !trimmed.startsWith("/\\") &&
    !trimmed.startsWith("/login")
  ) {
    return trimmed;
  }
  return "/finance";
};
