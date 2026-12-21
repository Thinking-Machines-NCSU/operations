import "server-only";

/**
 * Minimal client for OpenAI-compatible chat completions (DeepSeek, OpenRouter, and most others).
 * Pick the provider with LLM_PROVIDER; override the model with LLM_MODEL.
 */
const PROVIDERS = {
  deepseek: { baseUrl: "https://api.deepseek.com", keyVar: "DEEPSEEK_API_KEY", defaultModel: "deepseek-chat" },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", keyVar: "OPENROUTER_API_KEY", defaultModel: "deepseek/deepseek-chat" },
} as const;
export type ProviderName = keyof typeof PROVIDERS;

export function llmConfig() {
  const name = (process.env.LLM_PROVIDER || "deepseek") as ProviderName;
  const p = PROVIDERS[name];
  if (!p) throw new Error(`Unknown LLM_PROVIDER "${name}"; use ${Object.keys(PROVIDERS).join(" or ")}`);
  const apiKey = process.env[p.keyVar];
  if (!apiKey) throw new Error(`Missing env var ${p.keyVar} for LLM_PROVIDER=${name}`);
  return { provider: name, baseUrl: p.baseUrl, apiKey, model: process.env.LLM_MODEL || p.defaultModel };
}

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[]; reasoning_content?: string }
  | { role: "tool"; tool_call_id: string; content: string };

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type ToolDef = { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } };

export type ChatResult = {
  message: { content: string | null; tool_calls?: ToolCall[]; reasoning_content?: string };
  finishReason: string;
  usage: { input: number; output: number; cachedInput: number };
};

export async function chat(messages: ChatMessage[], tools: ToolDef[]): Promise<ChatResult> {
  const cfg = llmConfig();
  const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: cfg.model, messages, tools, tool_choice: "auto", max_tokens: 4000 }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`${cfg.provider} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = (await res.json()) as {
    choices: { message: ChatResult["message"]; finish_reason: string }[];
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      prompt_cache_hit_tokens?: number; // DeepSeek
      prompt_tokens_details?: { cached_tokens?: number }; // OpenAI/OpenRouter style
    };
  };
  const choice = body.choices[0];
  if (!choice) throw new Error(`${cfg.provider} returned no choices`);
  const u = body.usage ?? {};
  return {
    message: choice.message,
    finishReason: choice.finish_reason,
    usage: {
      input: u.prompt_tokens ?? 0,
      output: u.completion_tokens ?? 0,
      cachedInput: u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0,
    },
  };
}
