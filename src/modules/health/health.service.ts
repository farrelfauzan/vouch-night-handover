import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Env, REQUIRED_LLM_VARIABLES } from '../../config/env.schema';

@Injectable()
export class HealthService {
  constructor(private readonly config: ConfigService<Env, true>) {}

  check() {
    return {
      status: 'ok',
      modelConfigured: REQUIRED_LLM_VARIABLES.every((name) => Boolean(this.config.get(name, { infer: true }))),
      model: this.config.get('LLM_MODEL', { infer: true }) ?? null,
    };
  }
}
