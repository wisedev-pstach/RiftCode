/** Signals a Codex account or request limit without carrying raw CLI output into the UI. */
export class CodexRateLimitError extends Error {
 constructor() {
  super('Codex is rate limited or has reached a usage limit. Try again after the limit resets.');
 }
}

export function cliEvents(stdout: string): any[] {
 const events: any[] = [];
 for (const line of stdout.split(/\r?\n/)) {
  try {
   const event = JSON.parse(line);
   if (event && typeof event === 'object') events.push(event);
  } catch { /* The CLI can emit warnings alongside its JSON events. */ }
 }
 return events;
}

export function isCodexRateLimit(events: any[], stderr = ''): boolean {
 const limit = /(?:\b429\b|too many requests|usage[_ -]limit|rate[_ -]limit|insufficient[_ -]quota)/i;
 return limit.test(stderr) || events.some(event =>
  (event.type === 'error' || event.type === 'turn.failed') &&
  [event.error?.code, event.error?.message, event.message, event.error].some(value =>
   typeof value === 'string' && limit.test(value) || value === 429));
}
