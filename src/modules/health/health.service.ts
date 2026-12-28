import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Env } from '../../config/env.schema';

@Injectable()
export class HealthService {
  constructor(private readonly config: ConfigService<Env, true>) {}

  check() {
    return {
      status: 'ok',
      modelConfigured: Boolean(this.config.get('ANTHROPIC_API_KEY', { infer: true })),
      model: this.config.get('ANTHROPIC_MODEL', { infer: true }),
    };
  }
}
