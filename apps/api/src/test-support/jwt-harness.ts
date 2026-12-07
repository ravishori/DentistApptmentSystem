/** Test-only helpers for specs that authenticate with genuine signed JWTs (no Redis): in-memory cache and token minting. */
import { JwtService } from '@nestjs/jwt';

export class MemoryCache {
  private m = new Map<string, unknown>();
  keysSeen = new Set<string>();
  async get<T>(k: string): Promise<T | null> { return (this.m.get(k) as T) ?? null; }
  async set(k: string, v: unknown): Promise<void> { this.keysSeen.add(k); this.m.set(k, JSON.parse(JSON.stringify(v))); }
  async del(k: string): Promise<void> { this.m.delete(k); }
  async invalidatePattern(): Promise<void> { this.m.clear(); }
  async wrap<T>(k: string, fn: () => Promise<T>): Promise<T> { const c = await this.get<T>(k); if (c !== null) return c; const r = await fn(); await this.set(k, r); return r; }
}

const jwt = new JwtService({});
/** Sign an access token exactly as AuthService does (same payload shape), with an explicit test secret. */
export const signAccessToken = (payload: Record<string, unknown>, secret: string, expiresIn: string | number = '15m') =>
  jwt.sign(payload, { secret, expiresIn } as any);
export const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
