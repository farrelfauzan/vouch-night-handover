import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { CreateHandoverDto } from './dto/create-handover.dto';
import { HandoverResponseDto } from './dto/handover-response.dto';
import { HandoverService } from './handover.service';

@Controller('handover')
export class HandoverController {
  constructor(private readonly handover: HandoverService) {}

  @Post()
  @HttpCode(200)
  create(@Body() body: CreateHandoverDto): Promise<HandoverResponseDto> {
    return this.handover.generate(body);
  }

  @Get('sample')
  sample() {
    return this.handover.sample();
  }
}
