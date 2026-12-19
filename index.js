/**
 * dsh-EVE-SDE-Updater — Host entry.
 *
 * Owns one SdeGuard instance and publishes it twice:
 *   - as the `eve_sde` agent tool, so the assistant can check and proofread
 *     the SDE snapshot without a shell;
 *   - as the `/eve-sde/api` route the Web panel (client.js) reads.
 *
 * Both surfaces call the same guard methods; neither re-implements an
 * operation. The service rows this needs are optional: the plugin still loads
 * in a profile without `tools` or `webServer` (a headless profile), it simply
 * publishes fewer surfaces there.
 */
import { createApiHandler } from './lib/http.mjs';
import { resolveConfig, SdeGuard } from './lib/service.mjs';
import { createTool } from './lib/tool.mjs';

export const name = 'eve-sde-updater';

export function apply(ctx, config) {
  const cfg = resolveConfig(config);
  const guard = new SdeGuard(cfg, ctx);

  ctx.effect(() => {
    guard.init().catch((err) => {
      const logger = typeof ctx.logger === 'function' ? ctx.logger('eve-sde') : undefined;
      logger?.warn?.(`state directory unavailable: ${err?.message ?? err}`);
    });
    return () => guard.dispose();
  });

  ctx.inject(['tools'], (scoped) => {
    scoped.effect(() => scoped.tools.register(createTool(guard)));
  });

  ctx.inject(['webServer'], (scoped) => {
    scoped.effect(() =>
      scoped.webServer.register({
        kind: 'exact',
        path: cfg.apiPath,
        handler: createApiHandler(guard),
      }),
    );
  });
}
