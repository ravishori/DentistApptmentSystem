import {
  IsString, IsOptional, IsUUID, IsDateString, IsArray, ArrayMaxSize,
  ValidateNested, IsNumber, IsInt, IsIn, IsNotEmpty, MaxLength, Matches, IsObject, Min, Max,
} from 'class-validator';
import { SUPPORTED_FDI } from '../fdi';
import { Type, Transform } from 'class-transformer';

/** The production ValidationPipe uses implicit conversion, which would turn 5 or {} into "5" / "[object Object]". Keep the raw value so IsString rejects non-strings. */
const raw = () => Transform(({ obj, key }) => obj[key]);
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class VitalSignsDto {
  @ApiPropertyOptional() @IsOptional() @IsNumber() bloodPressureSystolic?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() bloodPressureDiastolic?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() pulse?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() temperature?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() weight?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() height?: number;
}

export const DIAGNOSIS_SEVERITIES = ['mild', 'moderate', 'severe'] as const;

/** One diagnosis (inline on a visit, or the body of POST .../diagnoses). Only these fields exist: clinicId, patientId, visitId, id, toothId are never taken from the body. */
export class DiagnosisItemDto {
  @ApiPropertyOptional({ description: 'FDI tooth number (permanent 11–48 or primary 51–85)' }) @IsOptional() @IsInt() @IsIn(SUPPORTED_FDI as number[]) fdiNumber?: number;
  @ApiPropertyOptional() @IsOptional() @raw() @IsString() @MaxLength(20) @Matches(/^[A-Za-z0-9][A-Za-z0-9.\-]*$/, { message: 'icdCode may contain only letters, digits, "." and "-"' }) icdCode?: string;
  @ApiProperty()          @raw() @IsString() @IsNotEmpty() @MaxLength(500) description!: string;
  @ApiPropertyOptional({ enum: DIAGNOSIS_SEVERITIES }) @IsOptional() @raw() @IsIn(DIAGNOSIS_SEVERITIES as unknown as string[]) severity?: string;
}

export class CreateVisitDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID()       appointmentId?: string;
  @ApiProperty()         @IsUUID()                     dentistId!: string;
  @ApiProperty()         @IsDateString()               visitDate!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) chiefComplaint?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10000) clinicalNotes?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject()
  @ValidateNested()      @Type(() => VitalSignsDto)    vitalSigns?: VitalSignsDto;
  @ApiPropertyOptional() @IsOptional() @IsArray() @ArrayMaxSize(50)
  @ValidateNested({ each: true }) @Type(() => DiagnosisItemDto)
  diagnoses?: DiagnosisItemDto[];
}

export class UpdateVisitDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) chiefComplaint?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10000) clinicalNotes?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject()
  @ValidateNested()      @Type(() => VitalSignsDto) vitalSigns?: VitalSignsDto;
}

/** GET timeline query: bounded so a hostile or malformed value can neither crash the query nor read an unbounded page. */
export class TimelineQueryDto {
  @ApiPropertyOptional({ default: 1 })  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number;
  @ApiPropertyOptional({ default: 10 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50)     limit?: number;
}
