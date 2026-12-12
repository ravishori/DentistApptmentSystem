import {
  IsUUID, IsString, IsNumber, IsOptional, IsArray,
  ValidateNested, IsEnum, IsDateString, Min, Max, IsInt, ArrayMinSize,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MaxTwoDecimals, StrictJsonValue } from '../../../common/validators/money.validators';

export class InvoiceItemDto {
  @ApiProperty() @IsString() description: string;
  @ApiPropertyOptional() @IsString() @IsOptional() toothNumber?: string;
  @ApiProperty() @StrictJsonValue() @IsInt() @Min(1) @Max(2_147_483_647) quantity: number;
  /** Rupees, at most 2 decimals, within NUMERIC(10,2) (WP-BILL-1). */
  @ApiProperty() @StrictJsonValue() @IsNumber() @MaxTwoDecimals() @Min(0) @Max(99_999_999.99) unitPrice: number;
  @ApiPropertyOptional({ default: 0 }) @StrictJsonValue() @IsNumber() @MaxTwoDecimals() @Min(0) @Max(100) @IsOptional() discountPercent?: number;
}

export class CreateInvoiceDto {
  @ApiProperty() @IsUUID() patientId: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() appointmentId?: string;
  /** O-8 D1: owning dentist of a MANUAL invoice (no appointment). Must be an active dentist of this clinic. Ignored/rejected when it contradicts the appointment. */
  @ApiPropertyOptional() @IsUUID() @IsOptional() dentistId?: string;

  @ApiProperty({ type: [InvoiceItemDto] })
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => InvoiceItemDto)
  items: InvoiceItemDto[];

  @ApiPropertyOptional({ default: 0 }) @StrictJsonValue() @IsNumber() @MaxTwoDecimals() @Min(0) @Max(100) @IsOptional() discountPercent?: number;
  @ApiProperty({ description: 'GST/tax rate in percent, 0 to 28, at most 2 decimals. REQUIRED: there is no default rate (per-clinic configuration is a future feature).' })
  @StrictJsonValue() @IsNumber() @MaxTwoDecimals() @Min(0) @Max(28) taxPercent: number;
  @ApiPropertyOptional() @IsDateString() @IsOptional() dueDate?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;
}

export class VerifyPaymentDto {
  @ApiProperty() @IsString() razorpay_order_id: string;
  @ApiProperty() @IsString() razorpay_payment_id: string;
  @ApiProperty() @IsString() razorpay_signature: string;
  @ApiProperty() @IsUUID() invoiceId: string;
}

export enum InvoiceStatusFilter {
  draft = 'draft', sent = 'sent', partially_paid = 'partially_paid', paid = 'paid', cancelled = 'cancelled',
}

export class FilterInvoicesDto {
  @ApiPropertyOptional({ enum: InvoiceStatusFilter })
  @IsEnum(InvoiceStatusFilter) @IsOptional() status?: InvoiceStatusFilter;

  @ApiPropertyOptional() @IsUUID() @IsOptional() patientId?: string;

  @ApiPropertyOptional({ default: 1 })
  @Type(() => Number) @IsInt() @Min(1) @IsOptional() page?: number = 1;

  @ApiPropertyOptional({ default: 20 })
  @Type(() => Number) @IsInt() @Min(1) @Max(100) @IsOptional() limit?: number = 20;
}
