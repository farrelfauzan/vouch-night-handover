import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import { Env } from '../../config/env.schema';
import { SourceEntryDto } from './dto/source-entry.dto';
import { ExtractionRepository } from './extraction.repository';
import { Extraction } from './tools/output-schema';
import { PROMPT_VERSION } from './tools/prompt';

export interface LogContext {
  hotelId: string;
  morningDate: string;
}

const CACHE_SIZE = 50;

@Injectable()
export class ExtractionService {
  /** Same input, same facts: repeat requests are stable and free. Holds promises, so concurrent repeats share a call. */
  private readonly cache = new Map<string, Promise<Extraction>>();

  constructor(
    private readonly repository: ExtractionRepository,
    private readonly config: ConfigService<Env, true>,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(ExtractionService.name);
  }

  async extract(sources: SourceEntryDto[], context: LogContext): Promise<Extraction> {
    const key = this.key(sources);
    const cached = this.cache.get(key);
    if (cached) {
      this.logger.info({ ...context, reason: 'cache_hit', sources: sources.length }, 'extraction reused');
      return cached;
    }
    const pending = this.call(sources, context);
    this.cache.set(key, pending);
    if (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
    try {
      return await pending;
    } catch (error) {
      this.cache.delete(key); // a failure must stay retryable
      throw error;
    }
  }

  /** Called when code could not verify all of a reply, so a retry asks the model again. */
  forget(sources: SourceEntryDto[]): void {
    this.cache.delete(this.key(sources));
  }

  private async call(sources: SourceEntryDto[], context: LogContext): Promise<Extraction> {
    const startedAt = Date.now();
    const reply = await this.repository.extract(sources);
    this.logger.info(
      {
        ...context,
        reason: 'model_call',
        model: reply.model,
        promptVersion: PROMPT_VERSION,
        sources: sources.length,
        facts: reply.extraction.facts.length,
        inputTokens: reply.inputTokens,
        outputTokens: reply.outputTokens,
        durationMs: Date.now() - startedAt,
      },
      'extraction finished',
    );
    return reply.extraction;
  }

  private key(sources: SourceEntryDto[]): string {
    const parts = [
      PROMPT_VERSION,
      this.config.get('LLM_BASE_URL', { infer: true }),
      this.config.get('LLM_MODEL', { infer: true }),
      this.config.get('LLM_REASONING_EFFORT', { infer: true }),
      sources,
    ];
    return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  }
}
