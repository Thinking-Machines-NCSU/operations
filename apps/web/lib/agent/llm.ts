import "server-only";

/**
 * Minimal client for OpenAI-compatible chat completions (DeepSeek, OpenCode Go, OpenRouter, and most others).
 * Pick the provider with LLM_PROVIDER; override the model with LLM_MODEL.
 */
const PROVIDERS = {
  deepseek: { baseUrl: "https://api.deepseek.com", keyVar: "DEEPSEEK_API_KEY", defaultModel: "deepseek-chat" },
  "opencode-go": { baseUrl: "https://opencode.ai/inference/go/openai/v1", keyVar: "OPENCODE_API_KEY", defaultModel: "deepseek-v4.1-flash" },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", keyVar: "OPENROUTER_API_KEY", defaultModel: "deepseek/deepseek-v4.1-flash-1214" },
} as const;
export type ProviderName = keyof typeof PROVIDERS;

export function llmConfig() {
  const name = (process.env.LLM_PROVIDER || "deepseek") as ProviderName;
  const p = PROVIDERS[name];
  if (!p) throw new Error(`Unknown LLM_PROVIDER "${name}"; use ${Object.keys(PROVIDERS).join(", ")}`);
  const apiKey = process.env[p.keyVar];
  if (!apiKey) throw new Error(`Missing env var ${p.keyVar} for LLM_PROVIDER=${name}`);
  return { provider: name, baseUrl: p.baseUrl, apiKey, model: process.env.LLM_MODEL || p.defaultModel };
}

/**
 * OpenRouter sells the same model through dozens of hosts, and the dearest charge over ten times what the cheapest do. Left
 * alone it mixes them, so the same work could cost twice as much from one day to the next. This asks for the cheapest that
 * keeps nothing it's sent and runs the model at 8-bit or better. Prices are dollars per million tokens.
 */
const HOSTS = { zdr: true, data_collection: "deny", quantizations: ["fp8", "fp16", "bf16", "fp32"], sort: "price" };
const MAX_PRICE = { prompt: 0.1, completion: 0.4 };

/** Settings a run needs that this server doesn't have, by name. */
export function missingRunSettings(): string[] {
  const p = PROVIDERS[(process.env.LLM_PROVIDER || "deepseek") as ProviderName];
  return [p ? p.keyVar : "LLM_PROVIDER", "DISCORD_BOT_TOKEN"].filter((name) => (name === "LLM_PROVIDER" ? !p : !process.env[name]));
}

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[]; reasoning_content?: string; reasoning_details?: unknown[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type ToolDef = { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } };

export type ChatResult = {
  message: { content: string | null; tool_calls?: ToolCall[]; reasoning_content?: string; reasoning_details?: unknown[] };
  finishReason: string;
  usage: { input: number; output: number; cachedInput: number; cost?: number; /** Which host ran it, from OpenRouter. */ host?: string };
};

/** The request may have been billed, but no usable reply came back, so its cost is unknown. */
export class UnknownCostError extends Error {}

/**
 * One model call, never retried. `sessionId` must stay the same for related calls (it keeps caching effective);
 * OpenCode Go rejects requests without it. `think: false` skips reasoning, for writing jobs where it can use up the
 * whole reply (only OpenRouter has a switch for it).
 */
export async function chat(messages: ChatMessage[], tools: ToolDef[], sessionId: string, { think = true } = {}): Promise<ChatResult> {
  const cfg = llmConfig();
  const request = (maxPrice: boolean) => ({
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.apiKey}`,
      "Content-Type": "application/json",
      "User-Agent": "club-operations-agent/1.0",
      ...(cfg.provider === "opencode-go" ? { "x-opencode-session": sessionId } : {}),
    },
    body: JSON.stringify({
      model: cfg.model,
      messages,
      ...(tools.length ? { tools, tool_choice: "auto" } : {}),
      // Thinking counts too, and a long review can need more than 8,000. Only what's used is billed.
      max_tokens: 16000,
      // Keeps the whole session on one host, so the repeated prompt is billed at the cached rate.
      ...(cfg.provider === "openrouter" ? { session_id: sessionId, reasoning: think ? { effort: "low" } : { enabled: false }, provider: { ...HOSTS, ...(maxPrice ? { max_price: MAX_PRICE } : {}) } } : {}),
    }),
    cache: "no-store",
  }) as const;
  let res: Response;
  let raw: string;
  try {
    res = await fetch(`${cfg.baseUrl}/chat/completions`, request(true));
    raw = await res.text();
    // No host is that cheap right now. Nothing ran, so nothing was charged: take the cheapest there is.
    if (cfg.provider === "openrouter" && res.status === 404 && /no (allowed |available )?(providers|endpoints)/i.test(raw)) {
      res = await fetch(`${cfg.baseUrl}/chat/completions`, request(false));
      raw = await res.text();
    }
  } catch (e) {
    throw new UnknownCostError(`${cfg.provider} connection failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) throw new Error(`${cfg.provider} ${res.status}: ${raw.slice(0, 300)}`);
  type Body = {
    provider?: string;
    choices?: { message: ChatResult["message"] & { reasoning?: string }; finish_reason: string }[];
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      prompt_cache_hit_tokens?: number; // DeepSeek
      cost?: number; // OpenRouter: amount charged for this call
      prompt_tokens_details?: { cached_tokens?: number }; // OpenAI/OpenRouter style
    };
  };
  let body: Body;
  try {
    body = JSON.parse(raw) as Body;
  } catch {
    throw new UnknownCostError(`${cfg.provider} sent a reply that isn't JSON: ${raw.trim().slice(0, 300)}`);
  }
  const choice = body.choices?.[0];
  if (!choice?.message) throw new UnknownCostError(`${cfg.provider} returned no message: ${raw.trim().slice(0, 300)}`);
  const u = body.usage ?? {};
  return {
    message: { ...choice.message, reasoning_content: choice.message.reasoning_content ?? choice.message.reasoning },
    finishReason: choice.finish_reason,
    usage: {
      input: u.prompt_tokens ?? 0,
      output: u.completion_tokens ?? 0,
      cachedInput: u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0,
      ...(typeof u.cost === "number" ? { cost: u.cost } : {}),
      ...(typeof body.provider === "string" ? { host: body.provider } : {}),
    },
  };
}
