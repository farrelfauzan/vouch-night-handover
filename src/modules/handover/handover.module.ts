import { Module } from '@nestjs/common';
import { ExtractionModule } from '../extraction/extraction.module';
import { HandoverController } from './handover.controller';
import { HandoverRepository } from './handover.repository';
import { HandoverService } from './handover.service';

@Module({
  imports: [ExtractionModule],
  controllers: [HandoverController],
  providers: [HandoverService, HandoverRepository],
  exports: [HandoverService],
})
export class HandoverModule {}
