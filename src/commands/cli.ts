import 'reflect-metadata';
import { CommandFactory } from 'nest-commander';
import { CommandsModule } from './commands.module';

async function main() {
  const fail = (error: Error) => {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  };
  await CommandFactory.run(CommandsModule, { logger: ['error'], errorHandler: fail, serviceErrorHandler: fail });
}

void main();
