import { pino } from "pino";

export function createLogger(name: string, level = process.env.LOG_LEVEL ?? "info") {
  return pino({
    name,
    level,
    // Never log credentials, even by accident (architecture section 8).
    redact: ["req.headers.authorization", "*.secret", "*.secretCurrent", "*.apiKey", "*.password"],
  });
}

export type Logger = ReturnType<typeof createLogger>;
