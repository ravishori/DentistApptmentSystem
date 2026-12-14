/** Transactional mail contracts. "accepted" means the transport took the message; it is NOT inbox delivery and never claims to be. */
export interface MailMessage { to: string; subject: string; html: string; text: string }
export type MailFailure = 'connection' | 'auth' | 'timeout' | 'recipient_rejected' | 'temporary' | 'config' | 'disabled' | 'unknown';
export type MailResult =
  | { state: 'accepted'; attempts: number; transport: string; messageId?: string }
  | { state: 'failed'; attempts: number; transport: string; failure: MailFailure };
export abstract class MailTransport {
  abstract readonly name: string;
  /** Resolves on acceptance; rejects with an Error carrying nodemailer-style `code`/`responseCode` on failure. */
  abstract deliver(message: MailMessage, from: string): Promise<{ messageId?: string }>;
}
