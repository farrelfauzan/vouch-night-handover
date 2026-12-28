import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Env } from '../../config/env.schema';
import { SourceEntryDto } from './dto/source-entry.dto';
import { Extraction, extractionSchema } from './tools/output-schema';
import { SYSTEM_PROMPT, userMessage } from './tools/prompt';

export type ExtractionFailure = 'model_not_configured' | 'model_timeout' | 'model_error' | 'model_bad_output';

export class ExtractionError extends Error {
  constructor(
    readonly reason: ExtractionFailure,
    detail: string,
    options?: ErrorOptions,
  ) {
    super(`${reason}: ${detail}`, options);
  }
}

export interface ExtractionReply {
  extraction: Extraction;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** The only place that talks to the LLM. */
@Injectable()
export class ExtractionRepository {
  private client?: Anthropic;

  constructor(private readonly config: ConfigService<Env, true>) {}

  async extract(sources: SourceEntryDto[]): Promise<ExtractionReply> {
    const client = this.getClient();
    try {
      const response = await client.beta.messages.parse({
        model: this.config.get('ANTHROPIC_MODEL', { infer: true }),
        max_tokens: 16_000,
        // If a safety classifier declines the request, the API re-runs it on another model.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: {
          effort: this.config.get('EXTRACTION_EFFORT', { infer: true }),
          format: betaZodOutputFormat(extractionSchema),
        },
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: userMessage(sources) }],
      });
      // Truncated, refused or schema-breaking output is a failure, not a short handover.
      if (response.stop_reason !== 'end_turn' || !response.parsed_output) {
        throw new ExtractionError('model_bad_output', `stop_reason ${response.stop_reason}`);
      }
      return {
        extraction: response.parsed_output,
        model: response.model,
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
      };
    } catch (error) {
      throw this.classify(error);
    }
  }

  private getClient(): Anthropic {
    const apiKey = this.config.get('ANTHROPIC_API_KEY', { infer: true });
    if (!apiKey) throw new ExtractionError('model_not_configured', 'ANTHROPIC_API_KEY is not set');
    this.client ??= new Anthropic({
      apiKey,
      timeout: this.config.get('EXTRACTION_TIMEOUT_MS', { infer: true }),
      maxRetries: 1,
    });
    return this.client;
  }

  private classify(error: unknown): ExtractionError {
    if (error instanceof ExtractionError) return error;
    if (error instanceof Anthropic.APIConnectionTimeoutError) {
      return new ExtractionError('model_timeout', 'no reply in time', { cause: error });
    }
    if (error instanceof Anthropic.APIError) {
      return new ExtractionError('model_error', `API status ${error.status ?? 'none'}`, { cause: error });
    }
    return new ExtractionError('model_bad_output', 'reply did not match the schema', { cause: error });
  }
}
