import { IsUUID, IsArray, ArrayMinSize, ArrayMaxSize, ArrayUnique, IsNumber, IsOptional, IsDateString, IsString, MaxLength, Min, Max } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MaxTwoDecimals, StrictJsonValue } from '../../../common/validators/money.validators';
import { IsStrictBoolean } from '../../../common/validators/strict-boolean';

/**
 * R-01 (DE-R01-TDS-001 v1.6 section 14.1): invoice ONE batch of completed plan items at ONE explicit tax rate. The request carries no prices, no
 * clinic, no patient and no dentist: prices come from the locked plan items, the clinic from the verified token. Unknown fields are rejected by
 * the global ValidationPipe (forbidNonWhitelisted).
 */
export class InvoicePlanItemsDto {
  @ApiProperty({ type: [String], description: '1 to 50 distinct ids of COMPLETED, not yet invoiced items of this plan' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ArrayUnique() @IsUUID('all', { each: true })
  itemIds: string[];

  @ApiProperty({ description: 'GST rate in percent, 0 to 28, at most 2 decimals. REQUIRED: there is no default rate.' })
  @StrictJsonValue() @IsNumber() @MaxTwoDecimals() @Min(0) @Max(28)
  taxPercent: number;

  @ApiPropertyOptional({ description: 'Invoice-level discount for THIS batch only, 0 to 100, at most 2 decimals' })
  @StrictJsonValue() @IsNumber() @MaxTwoDecimals() @Min(0) @Max(100) @IsOptional()
  discountPercent?: number;

  @ApiPropertyOptional() @IsDateString() @IsOptional() dueDate?: string;
  @ApiPropertyOptional() @IsString() @MaxLength(1000) @IsOptional() notes?: string;

  @ApiPropertyOptional({ description: 'Acknowledge that a completion appointment of these items already has an invoice (possible duplicate billing)' })
  @IsStrictBoolean() @IsOptional()   // strict: implicit conversion must not turn "yes" into true
  acknowledgeExistingInvoice?: boolean;
}
