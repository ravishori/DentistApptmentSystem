import {
  Injectable, NestInterceptor, ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { Reflector } from '@nestjs/core';
import { SKIP_TRANSFORM_KEY } from '../decorators/skip-transform.decorator';

export interface ApiResponse<T> {
  success:   boolean;
  data:      T;
  timestamp: string;
  path:      string;
}

@Injectable()
export class TransformInterceptor<T>
  implements NestInterceptor<T, ApiResponse<T>>
{
  constructor(private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<ApiResponse<T>> {
    if (this.reflector.getAllAndOverride<boolean>(SKIP_TRANSFORM_KEY, [ctx.getHandler(), ctx.getClass()])) return next.handle();
    const http = ctx.switchToHttp();
    const req = http.getRequest();
    const res = http.getResponse();
    return next.handle().pipe(
      map((data) => {
        // A handler that has set Content-Type: text/csv and returns the CSV text is a file download: send it RAW. Wrapping it in the
        // JSON envelope would put JSON inside the .csv file. Every other response keeps the envelope.
        const type = typeof res?.getHeader === 'function' ? res.getHeader('Content-Type') : undefined;
        if (typeof data === 'string' && typeof type === 'string' && /^text\/csv(?![\w-])/i.test(type)) return data as unknown as ApiResponse<T>;
        return {
          success:   true,
          data,
          timestamp: new Date().toISOString(),
          path:      req.url,
        };
      }),
    );
  }
}
