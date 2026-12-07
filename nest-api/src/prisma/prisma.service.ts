import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { PrismaClient, Prisma } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient<Prisma.PrismaClientOptions, 'query' | 'info' | 'warn' | 'error'> implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super({
      log: [
        { emit: 'event', level: 'query' },
        { emit: 'event', level: 'error' },
        { emit: 'event', level: 'info' },
        { emit: 'event', level: 'warn' },
      ],
    });
  }

  private isTransientConnectionError(error: unknown): boolean {
    const errorCode =
      typeof error === 'object' && error !== null && 'errorCode' in error
        ? String((error as { errorCode?: unknown }).errorCode || '')
        : '';

    if (['P1001', 'P1002', 'P1008', 'P1017'].includes(errorCode)) {
      return true;
    }

    const message = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
    return [
      "can't reach database server",
      'connection timed out',
      'econnreset',
      'econnrefused',
      'server has closed the connection',
    ].some((pattern) => message.includes(pattern));
  }

  /**
   * Conecta ao banco com retentativas exponenciais curtas para absorver cold-starts transientes.
   */
  async connectWithRetry(maxAttempts = 3, baseDelayMs = 400): Promise<void> {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        await this.$connect();
        return;
      } catch (error) {
        if (!this.isTransientConnectionError(error) || attempt === maxAttempts) {
          throw error;
        }
        const delayMs = baseDelayMs * attempt;
        this.logger.warn(
          `Falha transitória ao conectar ao banco (tentativa ${attempt}/${maxAttempts}). Nova tentativa em ${delayMs}ms.`,
        );
        if (delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
    }
  }

  async onModuleInit() {
    this.$on('error', (event) => {
      this.logger.error(event.message, event.target);
    });
    this.$on('warn', (event) => {
      this.logger.warn(event.message, event.target);
    });
    this.$on('info', (event) => {
      this.logger.log(event.message, event.target);
    });
    this.$on('query', (event) => {
      // Oculta o output pesado das queries do Prisma se nao for ambiente local (opcional)
      if (process.env.NODE_ENV !== 'production') {
        this.logger.debug(`Query: ${event.query} -- Params: ${event.params} -- Duration: ${event.duration}ms`);
      }
    });

    await this.connectWithRetry();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
