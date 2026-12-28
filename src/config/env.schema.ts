import { z } from 'zod';

const blankAsUndefined = (value: unknown) => (value === '' ? undefined : value);

export const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.preprocess(blankAsUndefined, z.coerce.number().int().positive().default(3000)),
  LOG_LEVEL: z.preprocess(
    blankAsUndefined,
    z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  ),
  // Optional so the browser view and /health still come up without it; POST /handover then answers 503.
  ANTHROPIC_API_KEY: z.preprocess(blankAsUndefined, z.string().optional()),
  ANTHROPIC_MODEL: z.preprocess(blankAsUndefined, z.string().default('claude-opus-5-6')),
  EXTRACTION_EFFORT: z.preprocess(blankAsUndefined, z.enum(['low', 'medium', 'high']).default('medium')),
  EXTRACTION_TIMEOUT_MS: z.preprocess(blankAsUndefined, z.coerce.number().int().positive().default(120_000)),
  RATE_LIMIT_PER_MINUTE: z.preprocess(blankAsUndefined, z.coerce.number().int().positive().default(20)),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  }
  return parsed.data;
}
