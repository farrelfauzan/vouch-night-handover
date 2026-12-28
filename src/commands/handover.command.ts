import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { Command, CommandRunner, Option } from 'nest-commander';
import { validationOptions } from '../config/app.config';
import { CreateHandoverDto } from '../modules/handover/dto/create-handover.dto';
import { HandoverService } from '../modules/handover/handover.service';

interface HandoverOptions {
  morning: string;
  events?: string;
  prose?: string;
}

const messages = (errors: ValidationError[]): string[] =>
  errors.flatMap((e) => [...Object.values(e.constraints ?? {}), ...messages(e.children ?? [])]);

@Command({ name: 'handover', description: 'Generate a handover from data files and print it as JSON' })
export class HandoverCommand extends CommandRunner {
  constructor(private readonly handover: HandoverService) {
    super();
  }

  async run(_args: string[], options: HandoverOptions): Promise<void> {
    const feed = await this.handover.loadFeed(options.events, options.prose);
    const input = plainToInstance(CreateHandoverDto, { ...feed, morningDate: options.morning });
    const errors = await validate(input, { ...validationOptions });
    if (errors.length > 0) throw new Error(`Invalid input: ${messages(errors).join('; ')}`);
    process.stdout.write(`${JSON.stringify(await this.handover.generate(input), null, 2)}\n`);
  }

  @Option({ flags: '-m, --morning <date>', description: 'Handover morning, YYYY-MM-DD', required: true })
  parseMorning(value: string) {
    return value;
  }

  @Option({ flags: '-e, --events <path>', description: 'Events JSON (default: data/events.json)' })
  parseEvents(value: string) {
    return value;
  }

  @Option({ flags: '-p, --prose <path>', description: 'Prose log (default: data/night-logs.md)' })
  parseProse(value: string) {
    return value;
  }
}
