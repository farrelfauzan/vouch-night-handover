import { ConfigService } from '@nestjs/config';
import { Params } from 'nestjs-pino';
import pino from 'pino';
import { Env } from './env.schema';

/** One JSON object per line. The CLI logs to stderr so its stdout stays pure handover JSON. */
export function loggerConfig(config: ConfigService<Env, true>, destination: 1 | 2 = 1): Params {
  return {
    pinoHttp: [
      {
        level: config.get('LOG_LEVEL', { infer: true }),
        // Request bodies hold guest data, so only the method, URL and status are logged.
        serializers: {
          req: (req) => ({ id: req.id, method: req.method, url: req.url }),
          res: (res) => ({ statusCode: res.statusCode }),
        },
      },
      pino.destination({ dest: destination, sync: destination === 2 }),
    ],
  };
}
