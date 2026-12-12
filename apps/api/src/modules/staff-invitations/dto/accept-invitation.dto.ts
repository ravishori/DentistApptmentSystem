import { IsString, MaxLength } from 'class-validator';
import { KeepRaw } from '../../../common/validators/keep-raw';

/** The ONLY inputs of an acceptance: the token and the chosen password. Role, clinic, e-mail and user id are never read from the request. */
export class AcceptInvitationDto {
  @KeepRaw() @IsString() @MaxLength(200)
  token: string;

  @KeepRaw() @IsString() @MaxLength(1000)   // the policy (12 chars, 72 bytes, ...) is enforced by the service; this only bounds the payload
  password: string;
}
