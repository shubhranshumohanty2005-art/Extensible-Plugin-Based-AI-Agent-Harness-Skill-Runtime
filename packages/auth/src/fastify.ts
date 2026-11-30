import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { HarnessStore, UserRole } from '@agent-harness/store';
import { AuthService, hasScopes } from './service.js';
import { ForbiddenError, UnauthorizedError, type Actor } from './types.js';

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor | null;
  }
}

export interface FastifyAuthGuards {
  authenticate: (options?: { checkRevoked?: boolean }) => preHandlerHookHandler;
  requireRole: (...roles: UserRole[]) => preHandlerHookHandler;
  requireScope: (...scopes: string[]) => preHandlerHookHandler;
}

export function createFastifyAuthGuards(authService: AuthService, store: HarnessStore): FastifyAuthGuards {
  const authenticate = (options?: { checkRevoked?: boolean }): preHandlerHookHandler => {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const query = request.query as Record<string, unknown> | undefined;

        // Never accept Firebase tokens, API keys, or tickets in query strings
        if (
          typeof query?.token === 'string' ||
          typeof query?.apiKey === 'string' ||
          typeof query?.access_token === 'string' ||
          typeof query?.ticket === 'string'
        ) {
          store.appendAuditLog({
            uid: null,
            action: 'auth.failure',
            resource: request.url,
            ip: request.ip,
            result: 'denied',
            details: { reason: 'credentials_in_query_string_forbidden' },
          });
          return reply.code(401).send({ error: 'Unauthorized' });
        }

        request.actor = await authService.authenticateBearer(request.headers.authorization, {
          checkRevoked: options?.checkRevoked,
          ip: request.ip,
        });
      } catch (err) {
        if (err instanceof UnauthorizedError) {
          return reply.code(401).send({ error: 'Unauthorized' });
        }
        if (err instanceof ForbiddenError) {
          return reply.code(403).send({ error: err.message });
        }
        return reply.code(401).send({ error: 'Unauthorized' });
      }
    };
  };

  const requireRole = (...roles: UserRole[]): preHandlerHookHandler => {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      if (!request.actor) {
        return reply.code(401).send({ error: 'Unauthorized' });
      }
      if (!roles.includes(request.actor.role)) {
        store.appendAuditLog({
          uid: request.actor.uid,
          action: 'authz.denied',
          resource: request.url,
          ip: request.ip,
          result: 'denied',
          details: { requiredRoles: roles, actualRole: request.actor.role },
        });
        return reply.code(403).send({ error: 'Forbidden' });
      }
    };
  };

  const requireScope = (...scopes: string[]): preHandlerHookHandler => {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      if (!request.actor) {
        return reply.code(401).send({ error: 'Unauthorized' });
      }
      if (!hasScopes(request.actor, scopes)) {
        store.appendAuditLog({
          uid: request.actor.uid,
          action: 'authz.scope_denied',
          resource: request.url,
          ip: request.ip,
          result: 'denied',
          details: { requiredScopes: scopes },
        });
        return reply.code(403).send({ error: 'Forbidden: insufficient API key scope' });
      }
    };
  };

  return { authenticate, requireRole, requireScope };
}
