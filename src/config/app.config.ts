import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { PinoLogger } from 'nestjs-pino';
import { HttpExceptionFilter } from './http-exception.filter';

export const BODY_LIMIT = '2mb';

export const validationOptions = { transform: true, whitelist: true, stopAtFirstError: true } as const;

/** Shared by main.ts and the HTTP tests, so tests run the real pipeline. */
export async function configureApp(app: NestExpressApplication): Promise<void> {
  app.set('trust proxy', 1);
  app.use(helmet()); // default CSP: no inline scripts, which backs up the textContent-only rendering
  app.useBodyParser('json', { limit: BODY_LIMIT });
  app.useGlobalPipes(new ValidationPipe(validationOptions));
  app.useGlobalFilters(new HttpExceptionFilter(await app.resolve(PinoLogger)));
}
