import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';

@Catch(HttpException)
export class StealthNotFoundFilter implements ExceptionFilter {
  private readonly logger = new Logger(StealthNotFoundFilter.name);

  catch(exception: HttpException, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<any>();
    const response = ctx.getResponse<any>();

    const status = exception.getStatus();
    const exceptionBody = exception.getResponse();
    const bodyObj =
      typeof exceptionBody === 'object' && exceptionBody !== null
        ? (exceptionBody as Record<string, unknown>)
        : null;

    if (
      exception instanceof UnauthorizedException &&
      bodyObj?.code === 'OPS_PASSKEY_REQUIRED' &&
      request?.user?.isSuperAdmin === true
    ) {
      if (typeof response.setHeader === 'function') {
        response.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        response.setHeader('Pragma', 'no-cache');
        response.setHeader('X-Robots-Tag', 'noindex, nofollow');
      }
      response.status(HttpStatus.UNAUTHORIZED).json({
        statusCode: HttpStatus.UNAUTHORIZED,
        code: 'OPS_PASSKEY_REQUIRED',
        message: 'Chave de acesso necessária.',
      });
      return;
    }

    if (
      status === HttpStatus.UNAUTHORIZED ||
      status === HttpStatus.FORBIDDEN ||
      status === HttpStatus.NOT_FOUND
    ) {
      const method = request?.method || 'GET';
      const path = request?.originalUrl || request?.url || '/';
      const ip =
        request?.headers?.['x-forwarded-for'] ||
        request?.headers?.['x-real-ip'] ||
        request?.ip ||
        'unknown';
      const actor = request?.user?.email || request?.user?.legacyId || 'anon';

      this.logger.warn(
        `Acesso bloqueado (stealth 404): ${method} ${path} | actor=${actor} | ip=${ip}`,
      );

      response.status(HttpStatus.NOT_FOUND).json({
        statusCode: HttpStatus.NOT_FOUND,
        message: `Cannot ${method} ${path}`,
        error: 'Not Found',
      });
      return;
    }

    response
      .status(status)
      .json(
        typeof exceptionBody === 'object'
          ? exceptionBody
          : { statusCode: status, message: String(exceptionBody) },
      );
  }
}
