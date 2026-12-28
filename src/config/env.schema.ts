import { z } from 'zod';

const blankAsUndefined = (value: unknown) => (value === '' ? undefined : value);

export const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.preprocess(blankAsUndefined, z.coerce.number().int().positive().default(3000)),
  LOG_LEVEL: z.preprocess(
    blankAsUndefined,
    z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  ),
  // Any OpenAI-compatible API. Optional so the browser view and /health still come up without them;
  // POST /handover then answers 503.
  LLM_BASE_URL: z.preprocess(blankAsUndefined, z.url({ protocol: /^https?$/ }).optional()),
  LLM_API_KEY: z.preprocess(blankAsUndefined, z.string().optional()),
  LLM_MODEL: z.preprocess(blankAsUndefined, z.string().optional()),
  // json_object is for models without schema support; the reply is validated against the schema either way.
  LLM_RESPONSE_FORMAT: z.preprocess(blankAsUndefined, z.enum(['json_schema', 'json_object']).default('json_schema')),
  // Sent only when set, because providers and models differ in what they accept.
  LLM_REASONING_EFFORT: z.preprocess(blankAsUndefined, z.enum(['low', 'medium', 'high']).optional()),
  LLM_MAX_TOKENS: z.preprocess(blankAsUndefined, z.coerce.number().int().positive().optional()),
  // Two attempts must finish inside the 100 to 125 seconds after which proxies such as Cloudflare give up.
  LLM_TIMEOUT_MS: z.preprocess(blankAsUndefined, z.coerce.number().int().positive().default(45_000)),
  RATE_LIMIT_PER_MINUTE: z.preprocess(blankAsUndefined, z.coerce.number().int().positive().default(20)),
});

export type Env = z.infer<typeof envSchema>;

/** All three are needed before a handover can be generated. */
export const REQUIRED_LLM_VARIABLES = ['LLM_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL'] as const;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  }
  return parsed.data;
}
