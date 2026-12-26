import { config, type AIProviderName } from '../config.js';

export type AITaskType = 'commentary' | 'moderation' | 'ask' | 'summary' | 'general';

export interface GenerateOptions {
  system: string;
  prompt: string;
  task?: AITaskType;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  jsonMode?: boolean;
}

export class RateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RateLimitError';
  }
}

export interface AIProvider {
  readonly name: AIProviderName | 'multi';
  readonly isLiveLLM: boolean;
  readonly activeProviders?: AIProviderName[];
  generate(opts: GenerateOptions): Promise<string>;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

class GeminiProvider implements AIProvider {
  readonly name = 'gemini' as const;
  readonly isLiveLLM = true;

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async generate(opts: GenerateOptions): Promise<string> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: opts.system }] },
      contents: [{ role: 'user', parts: [{ text: opts.prompt }] }],
      generationConfig: {
        temperature: opts.temperature ?? 0.3,
        maxOutputTokens: opts.maxTokens ?? 180,
      },
    };
    if (opts.jsonMode) {
      (body.generationConfig as Record<string, unknown>).responseMimeType = 'application/json';
    }

    const res = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      opts.timeoutMs ?? config.aiTimeoutMs,
    );

    if (res.status === 429) throw new RateLimitError(`Gemini rate limited (${res.status})`);
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini error ${res.status}: ${errText.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('').trim();
    if (!text) throw new Error('Gemini returned empty text');
    return text;
  }
}

class OpenAICompatibleProvider implements AIProvider {
  readonly isLiveLLM = true;

  constructor(
    readonly name: 'groq' | 'openrouter' | 'openai' | 'ollama',
    private readonly endpoint: string,
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async generate(opts: GenerateOptions): Promise<string> {
    const body: Record<string, unknown> = {
      model: this.model,
      messages: [
        { role: 'system', content: opts.system },
        { role: 'user', content: opts.prompt },
      ],
      temperature: opts.temperature ?? 0.3,
      max_tokens: opts.maxTokens ?? 180,
    };
    if (opts.jsonMode && this.name !== 'ollama') {
      body.response_format = { type: 'json_object' };
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    if (this.name === 'openrouter') {
      headers['HTTP-Referer'] = 'https://krikbuzz.live';
      headers['X-Title'] = 'Krikbuzz Live';
    }

    const res = await fetchWithTimeout(
      this.endpoint,
      { method: 'POST', headers, body: JSON.stringify(body) },
      opts.timeoutMs ?? config.aiTimeoutMs,
    );

    if (res.status === 429) throw new RateLimitError(`${this.name} rate limited (${res.status})`);
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`${this.name} error ${res.status}: ${errText.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error(`${this.name} returned empty text`);
    return text;
  }
}

class CloudflareWorkersAIProvider implements AIProvider {
  readonly name = 'cloudflare' as const;
  readonly isLiveLLM = true;

  constructor(
    private readonly accountId: string,
    private readonly apiToken: string,
    private readonly model: string,
  ) {}

  async generate(opts: GenerateOptions): Promise<string> {
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(this.accountId)}/ai/run/${this.model}`;
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiToken}`,
        },
        body: JSON.stringify({
          messages: [
            { role: 'system', content: opts.system },
            { role: 'user', content: opts.prompt },
          ],
          temperature: opts.temperature ?? 0.2,
          max_tokens: opts.maxTokens ?? 140,
        }),
      },
      opts.timeoutMs ?? config.aiTimeoutMs,
    );
    if (res.status === 429) throw new RateLimitError(`Cloudflare AI rate limited (${res.status})`);
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Cloudflare AI error ${res.status}: ${errText.slice(0, 200)}`);
    }
    const data = (await res.json()) as { result?: { response?: string } };
    const text = data.result?.response?.trim();
    if (!text) throw new Error('Cloudflare AI returned empty text');
    return text;
  }
}

class FallbackOnlyProvider implements AIProvider {
  readonly name = 'fallback' as const;
  readonly isLiveLLM = false;
  readonly activeProviders: AIProviderName[] = [];

  async generate(): Promise<string> {
    throw new Error('No live LLM API key configured');
  }
}

/**
 * Multi-provider task router with automatic failover:
 *  - commentary  : Groq -> Cloudflare -> Gemini -> OpenRouter -> Ollama -> OpenAI
 *  - moderation  : Groq -> Cloudflare -> Gemini -> OpenRouter -> Ollama -> OpenAI
 *  - ask         : Gemini -> Groq -> OpenRouter -> Ollama -> Cloudflare -> OpenAI
 *  - summary     : Gemini -> Groq -> OpenRouter -> Ollama -> Cloudflare -> OpenAI
 */
class MultiProviderRouter implements AIProvider {
  readonly isLiveLLM = true;
  readonly name: AIProviderName | 'multi';
  readonly activeProviders: AIProviderName[];

  constructor(private readonly registry: Map<AIProviderName, AIProvider>) {
    this.activeProviders = [...registry.keys()];
    this.name = this.activeProviders.length === 1 ? this.activeProviders[0] : 'multi';
  }

  private orderForTask(task: AITaskType): AIProvider[] {
    const preferred: AIProviderName[] =
      task === 'commentary' || task === 'moderation'
        ? ['groq', 'cloudflare', 'gemini', 'openrouter', 'ollama', 'openai']
        : ['gemini', 'groq', 'openrouter', 'ollama', 'cloudflare', 'openai'];

    const ordered: AIProvider[] = [];
    for (const key of preferred) {
      const p = this.registry.get(key);
      if (p) ordered.push(p);
    }
    return ordered;
  }

  async generate(opts: GenerateOptions): Promise<string> {
    const candidates = this.orderForTask(opts.task ?? 'general');
    let lastError: unknown;
    for (const provider of candidates) {
      try {
        return await provider.generate(opts);
      } catch (err) {
        lastError = err;
        // Immediately fail over to next configured provider on 429 or transient errors
      }
    }
    if (lastError instanceof RateLimitError) throw lastError;
    throw lastError ?? new Error('All configured AI providers failed');
  }
}

export function createAIProvider(): AIProvider {
  const registry = new Map<AIProviderName, AIProvider>();

  if (config.groqApiKey) {
    registry.set(
      'groq',
      new OpenAICompatibleProvider(
        'groq',
        'https://api.groq.com/openai/v1/chat/completions',
        config.groqApiKey,
        config.groqModel,
      ),
    );
  }
  if (config.geminiApiKey) {
    registry.set('gemini', new GeminiProvider(config.geminiApiKey, config.geminiModel));
  }
  if (config.openrouterApiKey) {
    registry.set(
      'openrouter',
      new OpenAICompatibleProvider(
        'openrouter',
        'https://openrouter.ai/api/v1/chat/completions',
        config.openrouterApiKey,
        config.openrouterModel,
      ),
    );
  }
  if (config.cloudflareAccountId && config.cloudflareApiToken) {
    registry.set(
      'cloudflare',
      new CloudflareWorkersAIProvider(
        config.cloudflareAccountId,
        config.cloudflareApiToken,
        config.cloudflareModel,
      ),
    );
  }
  if (config.ollamaBaseUrl) {
    registry.set(
      'ollama',
      new OpenAICompatibleProvider(
        'ollama',
        `${config.ollamaBaseUrl.replace(/\/$/, '')}/v1/chat/completions`,
        '',
        config.ollamaModel,
      ),
    );
  }
  if (config.openaiApiKey) {
    registry.set(
      'openai',
      new OpenAICompatibleProvider(
        'openai',
        'https://api.openai.com/v1/chat/completions',
        config.openaiApiKey,
        config.openaiModel,
      ),
    );
  }

  // Respect explicit single-provider override when requested
  if (config.aiProvider === 'fallback') return new FallbackOnlyProvider();
  if (process.env.AI_PROVIDER && process.env.AI_PROVIDER !== 'auto') {
    const picked = registry.get(config.aiProvider);
    if (picked) return picked;
  }

  if (registry.size === 0) return new FallbackOnlyProvider();
  return new MultiProviderRouter(registry);
}
