import {
  IsEnum, IsOptional, IsString, IsArray, IsInt, IsIn, IsEmpty, ArrayMinSize, ArrayMaxSize, ArrayUnique, MaxLength,
} from 'class-validator';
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

export class UpdateToothDto {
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
