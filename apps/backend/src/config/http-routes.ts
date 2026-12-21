import type { INestApplication } from '@nestjs/common';
import type { Request, Response } from 'express';

export function configureHttpRoutes(app: INestApplication, apiPrefix: string): void {
  // Render probes the host root with GET and HEAD. Express handles HEAD for a GET route.
  app.getHttpAdapter().get('/', (_request: Request, response: Response) => {
    response.status(204).end();
  });
  app.setGlobalPrefix(apiPrefix.replace(/^\//, ''), {
    exclude: ['health', 'api/v1/health'],
  });
}
