import {
  IsEnum, IsString, IsOptional, IsUUID, IsDateString, Matches, MaxLength,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { AppointmentStatus } from '@prisma/client';
import { KeepRaw } from '../../../common/validators/keep-raw';

export class UpdateAppointmentStatusDto {
  @ApiPropertyOptional({ enum: AppointmentStatus })
  @IsEnum(AppointmentStatus)
  status: AppointmentStatus;

  @ApiPropertyOptional({ example: 'Patient requested cancellation' })
  @KeepRaw()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  reason?: string;

  @ApiPropertyOptional()
  @KeepRaw()
  @IsString()
  @MaxLength(5000)
  @IsOptional()
  clinicalNotes?: string;
}

export class RescheduleAppointmentDto {
  @ApiPropertyOptional({ example: '2024-11-20' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date: string;

  @ApiPropertyOptional({ example: '14:30' })
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'startTime must be HH:MM' })
  startTime: string;

  @ApiPropertyOptional()
  @KeepRaw()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  reason?: string;
}
