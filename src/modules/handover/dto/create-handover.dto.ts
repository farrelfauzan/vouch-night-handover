import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsNotEmpty, IsObject, IsOptional, IsString, MaxLength, ValidateBy, ValidateNested,
  ValidationOptions,
} from 'class-validator';
import { isCalendarDate, isTimestamp, isUtcOffset } from '../tools/shift-window';

const check = (name: string, validate: (v: unknown) => boolean, message: string) => (options?: ValidationOptions) =>
  ValidateBy({ name, validator: { validate, defaultMessage: () => `$property ${message}` } }, options);

const IsMorningDate = check('isMorningDate', isCalendarDate, 'must be a real calendar date, YYYY-MM-DD');
const IsEventTimestamp = check('isEventTimestamp', isTimestamp, 'must be a real ISO 8601 timestamp with a UTC offset');
const IsHotelOffset = check('isHotelOffset', isUtcOffset, 'must be a UTC offset such as +08:00');

export class HotelDto {
  @IsString() @IsNotEmpty() @MaxLength(100)
  id: string;

  @IsString() @IsNotEmpty() @MaxLength(200)
  name: string;

  @IsHotelOffset()
  timezone: string;
}

export class EventDto {
  @IsString() @IsNotEmpty() @MaxLength(100)
  id: string;

  @IsEventTimestamp()
  timestamp: string;

  @IsString() @MaxLength(100)
  type: string;

  @IsOptional() @IsString() @MaxLength(50)
  room?: string | null;

  @IsOptional() @IsString() @MaxLength(200)
  guest?: string | null;

  @IsString() @MaxLength(10_000)
  description: string;

  @IsOptional() @IsString() @MaxLength(50)
  status?: string | null;
}

export class CreateHandoverDto {
  @IsObject() @ValidateNested() @Type(() => HotelDto)
  hotel: HotelDto;

  @IsArray() @ArrayMaxSize(2000) @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => EventDto)
  events: EventDto[];

  @IsString() @MaxLength(200_000)
  proseText: string;

  @IsMorningDate()
  morningDate: string;
}
