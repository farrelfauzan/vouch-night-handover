import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/config/app.config';
import { ExtractionReply, ExtractionRepository } from '../../src/modules/extraction/extraction.repository';
import { Extraction } from '../../src/modules/extraction/tools/output-schema';
import { SourceEntryDto } from '../../src/modules/extraction/dto/source-entry.dto';

export const reply = (extraction: Extraction): ExtractionReply => ({ extraction, model: 'stub', inputTokens: 0, outputTokens: 0 });

/** The real app and HTTP pipeline with only the model call replaced. */
export async function createApp(extract: jest.Mock<Promise<ExtractionReply>, [SourceEntryDto[]]>) {
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ExtractionRepository)
    .useValue({ extract })
    .compile();
  const app = module.createNestApplication<NestExpressApplication>({ bodyParser: false });
  await configureApp(app);
  await app.init();
  return app;
}
