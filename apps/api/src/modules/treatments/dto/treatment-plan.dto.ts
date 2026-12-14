import {
  IsUUID, IsString, IsNumber, IsOptional, IsArray, ValidateNested, IsEnum, IsIn, IsInt, Min, Max,
  ArrayMinSize, ArrayMaxSize, ArrayUnique, MinLength, MaxLength, Matches,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MaxTwoDecimals, StrictJsonValue } from '../../../common/validators/money.validators';
import { IsStrictBoolean } from '../../../common/validators/strict-boolean';
import { SUPPORTED_FDI } from '../../ehr/fdi';
import { TreatmentPlanStatus } from '../treatment-plan.entity';

/** Surfaces the legacy entity already defined (M, D, O, B, L, F). */
export const TOOTH_SURFACES = ['M', 'D', 'O', 'B', 'L', 'F'] as const;
const FDI_STRINGS = SUPPORTED_FDI.map(String);

/** NUMERIC(10,2) on treatment_plan_items.unit_price / procedures.default_price. */
export const MAX_PRICE = 99_999_999.99;
/** quantity is SMALLINT in the baseline; 1000 is the product limit. */
export const MAX_QUANTITY = 1000;

export class PlanItemFieldsDto {
  @ApiPropertyOptional({ description: 'Catalog procedure of THIS clinic. Description and price default from it.' })
  @IsUUID() @IsOptional() procedureId?: string;

  @ApiPropertyOptional() @IsString() @MinLength(1) @MaxLength(500) @IsOptional() description?: string;

  @ApiPropertyOptional({ description: 'FDI tooth number (permanent 11–48, primary 51–85)' })
  @IsString() @Matches(/^\d{2}$/) @IsIn(FDI_STRINGS) @IsOptional() toothNumber?: string;

  @ApiPropertyOptional({ enum: TOOTH_SURFACES, isArray: true })
  @IsArray() @ArrayMaxSize(6) @ArrayUnique() @IsIn(TOOTH_SURFACES as unknown as string[], { each: true }) @IsOptional() surfaces?: string[];

  @ApiPropertyOptional({ default: 1 }) @StrictJsonValue() @IsInt() @Min(1) @Max(MAX_QUANTITY) @IsOptional() quantity?: number;

  /** Rupees, at most 2 decimals. Defaults to the catalog price when a procedure is chosen. */
  @ApiPropertyOptional() @StrictJsonValue() @IsNumber() @MaxTwoDecimals() @Min(0) @Max(MAX_PRICE) @IsOptional() unitPrice?: number;

  @ApiPropertyOptional({ default: 0 }) @StrictJsonValue() @IsNumber() @MaxTwoDecimals() @Min(0) @Max(100) @IsOptional() discountPct?: number;
}

export class CreateTreatmentPlanDto {
  @ApiProperty() @IsUUID() patientId: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(200) planTitle: string;
  @ApiPropertyOptional() @IsString() @MaxLength(2000) @IsOptional() diagnosis?: string;
  @ApiPropertyOptional() @IsString() @MaxLength(4000) @IsOptional() notes?: string;

  @ApiProperty({ type: [PlanItemFieldsDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => PlanItemFieldsDto)
  items: PlanItemFieldsDto[];
}

export class UpdateTreatmentPlanDto {
  @ApiPropertyOptional() @IsString() @MinLength(1) @MaxLength(200) @IsOptional() planTitle?: string;
  @ApiPropertyOptional() @IsString() @MaxLength(2000) @IsOptional() diagnosis?: string;
  @ApiPropertyOptional() @IsString() @MaxLength(4000) @IsOptional() notes?: string;
}

export class UpdatePlanStatusDto {
  @ApiProperty({ enum: TreatmentPlanStatus }) @IsEnum(TreatmentPlanStatus) status: TreatmentPlanStatus;
  /** Required to cancel an accepted or in-progress plan. Stored in the audit history. */
  @ApiPropertyOptional() @IsString() @MinLength(3) @MaxLength(500) @IsOptional() reason?: string;
}

export class AddPlanItemDto extends PlanItemFieldsDto {
  /** Required when the plan is already accepted (the amendment is recorded in the audit history). */
  @ApiPropertyOptional() @IsString() @MinLength(3) @MaxLength(500) @IsOptional() reason?: string;
}

export class UpdatePlanItemDto extends PlanItemFieldsDto {
  /** Required for any price, quantity or discount change after acceptance. */
  @ApiPropertyOptional() @IsString() @MinLength(3) @MaxLength(500) @IsOptional() reason?: string;
}

export class RemovePlanItemDto {
  @ApiPropertyOptional() @IsString() @MinLength(3) @MaxLength(500) @IsOptional() reason?: string;
}

export class CompletePlanItemDto {
  @ApiPropertyOptional({ description: 'Appointment (of the same patient and clinic) during which the work was done' })
  @IsUUID() @IsOptional() appointmentId?: string;
}

export class ListPlansQueryDto {
  @ApiPropertyOptional() @IsUUID() @IsOptional() patientId?: string;
  @ApiPropertyOptional({ enum: TreatmentPlanStatus }) @IsEnum(TreatmentPlanStatus) @IsOptional() status?: TreatmentPlanStatus;
  @ApiPropertyOptional({ default: 50 }) @Type(() => Number) @IsInt() @Min(1) @Max(100) @IsOptional() limit?: number = 50;
}

export class CreateProcedureDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(200) name: string;
  @ApiPropertyOptional() @IsString() @MinLength(1) @MaxLength(30) @IsOptional() code?: string;
  @ApiPropertyOptional() @IsString() @MaxLength(80) @IsOptional() category?: string;
  @ApiPropertyOptional() @IsString() @MaxLength(500) @IsOptional() description?: string;
  @ApiPropertyOptional({ default: 0 }) @StrictJsonValue() @IsNumber() @MaxTwoDecimals() @Min(0) @Max(MAX_PRICE) @IsOptional() defaultPrice?: number;
  @ApiPropertyOptional({ default: 30 }) @StrictJsonValue() @IsInt() @Min(5) @Max(600) @IsOptional() durationMins?: number;
}

export class UpdateProcedureDto {
  @ApiPropertyOptional() @IsString() @MinLength(1) @MaxLength(200) @IsOptional() name?: string;
  @ApiPropertyOptional() @IsString() @MinLength(1) @MaxLength(30) @IsOptional() code?: string;
  @ApiPropertyOptional() @IsString() @MaxLength(80) @IsOptional() category?: string;
  @ApiPropertyOptional() @IsString() @MaxLength(500) @IsOptional() description?: string;
  @ApiPropertyOptional() @StrictJsonValue() @IsNumber() @MaxTwoDecimals() @Min(0) @Max(MAX_PRICE) @IsOptional() defaultPrice?: number;
  @ApiPropertyOptional() @StrictJsonValue() @IsInt() @Min(5) @Max(600) @IsOptional() durationMins?: number;
  @ApiPropertyOptional() @IsStrictBoolean() @IsOptional() isActive?: boolean;
}
