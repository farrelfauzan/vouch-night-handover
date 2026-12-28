import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import OpenAI from 'openai';
import { Env, REQUIRED_LLM_VARIABLES } from '../../config/env.schema';
import { SourceEntryDto } from './dto/source-entry.dto';
import { Extraction, extractionJsonSchema, parseExtraction } from './tools/output-schema';
import { systemPrompt, userMessage } from './tools/prompt';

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
  /** Null when the provider does not report usage. */
  inputTokens: number | null;
  outputTokens: number | null;
}

const MAX_CALLS = 3;

/** The only place that talks to the LLM. Works with any OpenAI-compatible chat completions API. */
@Injectable()
export class ExtractionRepository {
  private client?: OpenAI;

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(ExtractionRepository.name);
  }

  /**
   * Some models stall, or return broken JSON for input they handle on the next try. So another call starts when
   * a reply is unusable or a third of the time is gone, without giving up on the calls still running. The first
   * usable reply wins.
   */
  extract(sources: SourceEntryDto[]): Promise<ExtractionReply> {
    const budget = this.config.get('LLM_TIMEOUT_MS', { infer: true });
    const abort = new AbortController();
    return new Promise((resolve, reject) => {
      let started = 0;
      let running = 0;
      let settled = false;
      let slow: NodeJS.Timeout | undefined;
      const settle = (finish: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(slow);
        clearTimeout(deadline);
        finish();
        abort.abort(); // the calls that lost
      };
      const deadline = setTimeout(
        () => settle(() => reject(new ExtractionError('model_timeout', 'no usable reply in time'))),
        budget,
      );
      const start = (): void => {
        clearTimeout(slow);
        started++;
        running++;
        if (started < MAX_CALLS) {
          slow = setTimeout(() => {
            this.logger.warn({ reason: 'model_slow', call: started }, 'model is slow, starting another call');
            start();
          }, budget / MAX_CALLS);
        }
        this.request(sources, abort.signal).then(
          (reply) => settle(() => resolve(reply)),
          (error: ExtractionError) => {
            running--;
            if (settled) return;
            if (error.reason === 'model_bad_output' && started < MAX_CALLS) {
              this.logger.warn({ reason: error.reason, detail: error.message }, 'unusable model reply, asking again');
              start();
            } else if (running === 0) {
              settle(() => reject(error));
            }
          },
        );
      };
      start();
    });
  }

  private async request(sources: SourceEntryDto[], signal: AbortSignal): Promise<ExtractionReply> {
    const client = this.getClient();
    const model = this.config.get('LLM_MODEL', { infer: true })!;
    const enforceSchema = this.config.get('LLM_RESPONSE_FORMAT', { infer: true }) === 'json_schema';
    try {
      const response = await client.chat.completions.create(
        {
          model,
          messages: [
            { role: 'system', content: systemPrompt() },
            { role: 'user', content: userMessage(sources) },
          ],
          response_format: enforceSchema
            ? { type: 'json_schema', json_schema: { name: 'extraction', strict: true, schema: extractionJsonSchema() } }
            : { type: 'json_object' },
          // Undefined values are left out of the request.
          reasoning_effort: this.config.get('LLM_REASONING_EFFORT', { infer: true }),
          max_tokens: this.config.get('LLM_MAX_TOKENS', { infer: true }),
        },
        { signal },
      );
      // Gateways can answer 200 with an error object and no choices.
      const choice = response.choices?.[0];
      if (!choice) throw new ExtractionError('model_error', 'reply has no choices');
      // Truncated, refused or filtered output is a failure, not a short handover.
      if (choice.finish_reason !== 'stop' || choice.message.refusal) {
        throw new ExtractionError('model_bad_output', `finish_reason ${choice.finish_reason}`);
      }
      const parsed = parseExtraction(choice.message.content ?? '');
      if ('problem' in parsed) throw new ExtractionError('model_bad_output', parsed.problem);
      return {
        extraction: parsed.extraction,
        model: response.model ?? model,
        inputTokens: response.usage?.prompt_tokens ?? null,
        outputTokens: response.usage?.completion_tokens ?? null,
      };
    } catch (error) {
      throw this.classify(error);
    }
  }

  private getClient(): OpenAI {
    const missing = REQUIRED_LLM_VARIABLES.filter((name) => !this.config.get(name, { infer: true }));
    if (missing.length > 0) throw new ExtractionError('model_not_configured', `${missing.join(', ')} not set`);
    this.client ??= new OpenAI({
      baseURL: this.config.get('LLM_BASE_URL', { infer: true }),
      apiKey: this.config.get('LLM_API_KEY', { infer: true }),
      timeout: this.config.get('LLM_TIMEOUT_MS', { infer: true }),
      maxRetries: 1,
    });
    return this.client;
  }

  private classify(error: unknown): ExtractionError {
    if (error instanceof ExtractionError) return error;
    if (error instanceof OpenAI.APIConnectionTimeoutError) {
      return new ExtractionError('model_timeout', 'no reply in time', { cause: error });
    }
    if (error instanceof OpenAI.APIError) {
      return new ExtractionError('model_error', `API status ${error.status ?? 'none'}`, { cause: error });
    }
    return new ExtractionError('model_error', 'unexpected client error', { cause: error });
  }
}
