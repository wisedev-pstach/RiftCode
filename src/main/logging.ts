import { createWriteStream, mkdirSync, renameSync, statSync, type WriteStream } from "node:fs";
import { join } from "node:path";
import { inspect } from "node:util";

export type LogLevel = "error" | "warn";

export interface LogEntry {
  /** A request overtaken by a repository change: expected, retried by the UI, recorded in the file only. */
  routine: boolean;
  /** Single readable line for the terminal that launched Rift. */
  summary: string;
  /** Stack traces and structured values, kept for the log file only. */
  detail: string;
}

const MAX_LOG_BYTES = 1024 * 1024;
const HANDLER_PREFIX = /^Error occurred in handler for '([^']+)':?\s*$/;

const OVERTAKEN = /scope is stale|lifetime changed|workspace changed/i;

function text(value: unknown): string {
  if (value instanceof Error) return value.message || value.name;
  if (typeof value === "string") return value;
  return inspect(value, { depth: 2, breakLength: Infinity });
}

/** Turn console arguments into a one-line summary plus the detail worth keeping on disk. */
export function describeLog(args: readonly unknown[]): LogEntry {
  const values = [...args];
  let prefix = "";
  const handler = typeof values[0] === "string" ? HANDLER_PREFIX.exec(values[0]) : null;
  if (handler) {
    // Electron reports a rejected ipcMain.handle call as a banner followed by the raw error.
    prefix = `${handler[1]} failed: `;
    values.shift();
  }
  const summary = (prefix + values.map(text).join(" ")).replace(/\s*[\r\n]+\s*/g, " ").trim();
  const detail = values
    .filter((value): value is Error => value instanceof Error)
    .map((error) => error.stack ?? "")
    .filter(Boolean)
    .join("\n");
  return { routine: handler !== null && OVERTAKEN.test(summary), summary: summary || "Unknown error", detail };
}

let infoStream: WriteStream | null = null;
/** Diagnostic breadcrumbs for the log file only; never printed to the terminal. */
export function logInfo(message: string): void {
  try {
    infoStream?.write(`${new Date().toISOString()} INFO ${message.replace(/\s*[\r\n]+\s*/g, " ")}\n`);
  } catch {
    // Diagnostics must never affect the application.
  }
}

function clock(now: Date): string {
  return [now.getHours(), now.getMinutes(), now.getSeconds()].map((part) => String(part).padStart(2, "0")).join(":");
}

export function formatConsoleLine(level: LogLevel, summary: string, now: Date): string {
  return `[rift ${clock(now)}] ${level === "error" ? "error" : "warning"}: ${summary}`;
}

function openLogFile(directory: string): { stream: WriteStream; path: string } | null {
  try {
    mkdirSync(directory, { recursive: true });
    const path = join(directory, "rift.log");
    try {
      if (statSync(path).size > MAX_LOG_BYTES) renameSync(path, join(directory, "rift.previous.log"));
    } catch {
      // No earlier log, or it is held open elsewhere: keep appending to the current file.
    }
    const stream = createWriteStream(path, { flags: "a" });
    stream.on("error", () => undefined);
    return { stream, path };
  } catch {
    return null;
  }
}

/**
 * Replace raw console.error/console.warn output in the main process with concise lines.
 * Full stack traces go to rift.log; set RIFT_DEBUG=1 to print them in the terminal too.
 */
export function installLogging(directory: string, debug = process.env.RIFT_DEBUG === "1"): string | null {
  const file = openLogFile(directory);
  infoStream = file?.stream ?? null;
  const original = { error: console.error.bind(console), warn: console.warn.bind(console) };
  let hinted = false;

  const write = (level: LogLevel, args: unknown[]): void => {
    try {
      const now = new Date();
      const entry = describeLog(args);
      if (entry.routine) {
        file?.stream.write(`${now.toISOString()} INFO ${entry.summary}\n`);
        return;
      }
      const line = formatConsoleLine(level, entry.summary, now);
      file?.stream.write(`${now.toISOString()} ${level.toUpperCase()} ${entry.summary}\n${entry.detail ? `${entry.detail}\n` : ""}`);
      process.stderr.write(`${line}\n`);
      if (debug && entry.detail) process.stderr.write(`${entry.detail}\n`);
      if (!debug && entry.detail && file && !hinted) {
        hinted = true;
        process.stderr.write(`[rift] details are written to ${file.path}\n`);
      }
    } catch {
      original[level](...args);
    }
  };

  console.error = (...args: unknown[]) => write("error", args);
  console.warn = (...args: unknown[]) => write("warn", args);
  return file?.path ?? null;
}
