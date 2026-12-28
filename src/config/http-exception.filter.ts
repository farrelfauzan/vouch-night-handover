import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { Request, Response } from 'express';
import { PinoLogger } from 'nestjs-pino';

const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 100) : undefined);

/** Every failed request leaves one log line saying which hotel, which morning and why. */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  constructor(private readonly logger: PinoLogger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<Request>();
    const { status, message } = this.describe(exception);
    const context = {
      hotelId: text(req.body?.hotel?.id),
      morningDate: text(req.body?.morningDate),
      status,
      reason: message,
    };
    if (status >= 500) this.logger.error({ ...context, err: exception }, 'request failed');
    else this.logger.warn(context, 'request rejected');

    if (res.headersSent) return void res.end();
    res.status(status).json({ statusCode: status, error: HttpStatus[status] ?? 'ERROR', message });
  }

  private describe(exception: unknown): { status: number; message: string | string[] } {
    if (exception instanceof HttpException) {
      const body = exception.getResponse() as string | { message?: string | string[] };
      return {
        status: exception.getStatus(),
        message: typeof body === 'string' ? body : (body.message ?? exception.message),
      };
    }
    // body-parser errors (malformed JSON, body too large) carry their own 4xx status.
    const status = (exception as { status?: unknown })?.status;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return { status, message: status === 413 ? 'Request body is too large.' : 'Malformed request body.' };
    }
    return { status: 500, message: 'Internal error; no handover was generated.' };
  }
}
