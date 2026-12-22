// Numbers for the ops console.
import type { Conversation } from './types.ts';

export function metrics(given: Conversation[]) {
  const all = given.filter((c) => !c.testRun);
  const contacted = all.filter((c) => c.messages.some((m) => m.from === 'agent'));
  const resolved = contacted.filter((c) => c.done && c.state !== 'opted_out');
  const rescued = resolved.filter((c) => c.outcome !== 'rto');
  const minutes = resolved.map((c) => (Date.parse(c.resolvedAt!) - Date.parse(c.createdAt)) / 60000).sort((a, b) => a - b);
  const sum = (f: (u: NonNullable<Conversation['llm']>) => number) => all.reduce((n, c) => n + (c.llm ? f(c.llm) : 0), 0);
  // Rupee cost: LLM tokens plus a per-message channel price (both set by env).
  const inr =
    (sum((u) => u.inputTokens) * Number(process.env.INR_PER_M_INPUT ?? 27) + sum((u) => u.outputTokens) * Number(process.env.INR_PER_M_OUTPUT ?? 225)) / 1e6 +
    contacted.reduce((n, c) => n + c.messages.filter((m) => m.from !== 'customer').length, 0) * Number(process.env.INR_PER_MESSAGE ?? 0);
  return {
    contacted: contacted.length,
    resolved: resolved.length,
    rescued: rescued.length,
    rescuedPct: contacted.length ? Math.round((1000 * rescued.length) / contacted.length) / 10 : 0,
    medianMinutesToResolve: minutes.length ? Math.round(minutes[Math.floor(minutes.length / 2)] * 10) / 10 : null,
    needsOps: all.filter((c) => c.handoff).length,
    llmCalls: sum((u) => u.calls),
    inrPerRescue: rescued.length ? Math.round((10000 * inr) / rescued.length) / 10000 : null,
  };
}
