import { type CoreContext, followSuggestions } from '@disbigle/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parse } from '../http.ts';
import { requireUser } from '../plugins/auth.ts';

const query = z.object({ limit: z.coerce.number().int().min(1).max(40).default(20) });

/** "Who to follow": accounts suggested to the signed-in user. */
export async function suggestionRoutes(app: FastifyInstance, { ctx }: { ctx: CoreContext }) {
  app.get('/', async (request) => {
    const { limit } = parse(query, request.query);
    return followSuggestions(ctx, requireUser(request).actorId, limit);
  });
}
