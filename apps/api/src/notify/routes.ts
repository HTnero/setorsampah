/** Web Push subscriptions from the PWA (NOTIF-2, DESIGN 9). */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../config';
import { q } from '../db/tx';
import { parse, requireAuth } from '../http/auth';
import type { Services } from '../http/services';

const base64url = z.string().regex(/^[A-Za-z0-9_-]+$/);
const subscription = z.object({
  endpoint: z.string().url().startsWith('https://').max(1000),
  keys: z.object({ p256dh: base64url.min(80).max(100), auth: base64url.min(16).max(30) }),
});

export function pushRoutes(app: FastifyInstance, s: Services): void {
  app.get('/v1/push/key', async () => ({ publicKey: config.vapid.publicKey }));

  app.get('/v1/push/subscriptions', async (request) => {
    const auth = requireAuth(request);
    const { rows } = await q<{ count: number }>(
      s.pool,
      'SELECT COUNT(*)::int AS count FROM push_subscriptions WHERE user_id = $1 AND revoked_at IS NULL',
      [auth.userId],
    );
    return { subscriptions: rows[0]?.count ?? 0 };
  });

  app.post('/v1/push/subscriptions', async (request, reply) => {
    const auth = requireAuth(request);
    const body = parse(subscription, request.body);
    // The same browser may sign in as someone else: the subscription follows the session.
    await q(
      s.pool,
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh,
         auth = EXCLUDED.auth, revoked_at = NULL`,
      [auth.userId, body.endpoint, body.keys.p256dh, body.keys.auth, s.clock()],
    );
    reply.code(201);
    return { subscribed: true };
  });

  app.post('/v1/push/subscriptions/remove', async (request) => {
    const auth = requireAuth(request);
    const { endpoint } = parse(z.object({ endpoint: z.string().max(1000) }), request.body);
    await q(
      s.pool,
      'UPDATE push_subscriptions SET revoked_at = $3 WHERE endpoint = $1 AND user_id = $2 AND revoked_at IS NULL',
      [endpoint, auth.userId, s.clock()],
    );
    return { subscribed: false };
  });
}
