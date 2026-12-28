import { Module } from '@nestjs/common';
import { ExtractionRepository } from './extraction.repository';
import { ExtractionService } from './extraction.service';

@Module({ providers: [ExtractionService, ExtractionRepository], exports: [ExtractionService] })
export class ExtractionModule {}
