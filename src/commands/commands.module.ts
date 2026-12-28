import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { Env, validateEnv } from '../config/env.schema';
import { loggerConfig } from '../config/logger.config';
import { HandoverModule } from '../modules/handover/handover.module';
import { HandoverCommand } from './handover.command';

/** The same modules as the web app, without the HTTP layer. */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => loggerConfig(config, 2),
    }),
    HandoverModule,
  ],
  providers: [HandoverCommand],
})
export class CommandsModule {}
