import {
  IsEnum, IsOptional, IsString, IsArray, IsInt, IsIn, IsEmpty, ArrayMinSize, ArrayMaxSize, ArrayUnique, MaxLength, MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { SUPPORTED_FDI } from '../fdi';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export enum ToothCondition {
  HEALTHY    = 'healthy',
  DECAYED    = 'decayed',
  FILLED     = 'filled',
  MISSING    = 'missing',
  CROWN      = 'crown',
  IMPLANT    = 'implant',
  ROOT_CANAL = 'root_canal',
  BRIDGE     = 'bridge',
  FRACTURED  = 'fractured',
  EXTRACTED  = 'extracted',
  UNERUPTED  = 'unerupted',
  IMPACTED   = 'impacted',
  WATCH      = 'watch',
  VENEER     = 'veneer',
}

export enum ToothSurface {
  MESIAL   = 'mesial',
  DISTAL   = 'distal',
  BUCCAL   = 'buccal',
  LINGUAL  = 'lingual',
  OCCLUSAL = 'occlusal',
  INCISAL  = 'incisal',
}

// Reads the RAW JSON value: the global pipe's implicit conversion would otherwise turn 12345 or {} into a string that passes IsString.
const trimString = () => Transform(({ obj, key }) => { const v = (obj as Record<string, unknown> | null | undefined)?.[key]; return typeof v === 'string' ? v.trim() : v; }, { toClassOnly: true });
export const AMENDMENT_REASON_MIN = 3;
export const AMENDMENT_REASON_MAX = 500;

export class UpdateToothDto {
  /** CH-1A: every clinical amendment states why. Stored with the superseded state, the actor and the time in the tooth's history. */
  @ApiProperty({ description: 'Why the tooth record is being changed (3-500 characters). Required for every amendment.' })
  @trimString() @IsString() @MinLength(AMENDMENT_REASON_MIN) @MaxLength(AMENDMENT_REASON_MAX)
  reason!: string;

  @ApiProperty({ enum: ToothCondition })
  @IsEnum(ToothCondition)
  condition!: ToothCondition;

  @ApiPropertyOptional({ type: [String], enum: ToothSurface })
  @IsOptional() @IsArray() @ArrayMaxSize(6) @ArrayUnique() @IsEnum(ToothSurface, { each: true })
  affectedSurfaces?: ToothSurface[];

  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(1000)
  notes?: string;

  /** Not stored anywhere (the teeth table has no such column). Rejected explicitly rather than silently dropped; use `notes`. */
  @ApiPropertyOptional({ description: 'Unsupported: rejected with 400. Use notes.' })
  @IsEmpty({ message: 'treatmentNote is not supported; use notes' })
  treatmentNote?: string;
}

export class BulkUpdateToothDto {
  @ApiProperty({ description: 'Why these tooth records are being changed (3-500 characters). Required for every amendment.' })
  @trimString() @IsString() @MinLength(AMENDMENT_REASON_MIN) @MaxLength(AMENDMENT_REASON_MAX)
  reason!: string;

  @ApiProperty({ type: [Number], description: 'FDI tooth numbers: permanent 11–18, 21–28, 31–38, 41–48; primary 51–55, 61–65, 71–75, 81–85' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(SUPPORTED_FDI.length) @ArrayUnique() @IsInt({ each: true }) @IsIn(SUPPORTED_FDI as number[], { each: true })
  fdiNumbers!: number[];

  @ApiProperty({ enum: ToothCondition })
  @IsEnum(ToothCondition)
  condition!: ToothCondition;

  @ApiPropertyOptional({ type: [String], enum: ToothSurface })
  @IsOptional() @IsArray() @ArrayMaxSize(6) @ArrayUnique() @IsEnum(ToothSurface, { each: true })
  affectedSurfaces?: ToothSurface[];

  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(1000)
  notes?: string;
}
