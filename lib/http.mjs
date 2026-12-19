/**
 * The JSON route the Web panel talks to: `GET /eve-sde/api?action=…` for reads
 * and `POST /eve-sde/api` for operations.
 *
 * Requests must carry `x-eve-sde-client: 1`. A browser sends a preflight for a
 * custom header on a cross-origin request, and this route answers no CORS
 * preflight, so another site cannot drive the plugin through the user's browser
 * even though the DSH server itself has no route-level auth.
 */

const MAX_BODY = 1 << 20;

function send(res, status, payload, { head = false } = {}) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(head ? undefined : body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('request body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function dispatch(guard, action, payload) {
  switch (action) {
    case 'status':
      return await guard.status();
    case 'check':
      return await guard.checkUpdate();
    case 'fetch':
      return await guard.fetchSnapshot({ force: payload?.force === true });
    case 'adopt':
      return await guard.adoptArchive({ path: payload?.path, expectBuild: payload?.expectBuild ?? null });
    case 'audit':
      return { job: guard.startAudit({ saveAsBaseline: payload?.saveAsBaseline === true }) };
    case 'baseline':
      return { job: guard.startAudit({ saveAsBaseline: true }) };
    case 'snapshot':
      return await guard.buildTypesSnapshot();
    case 'types-diff':
      return await guard.diffTypeSnapshots({ from: payload?.from, to: payload?.to });
    case 'reports':
      return await guard.listReports();
    case 'report':
      return await guard.readReport(payload?.id);
    case 'import':
      return await guard.importReport({ title: payload?.title, source: payload?.source, text: payload?.text });
    case 'clean':
      return await guard.cleanCache();
    default:
      throw Object.assign(new Error(`unknown action: ${action}`), { status: 400 });  }
}

export function createApiHandler(guard) {
  return async (req, res) => {
    const head = req.method === 'HEAD';
    try {
      if (req.headers['x-eve-sde-client'] !== '1') {
        send(res, 403, { ok: false, error: 'missing x-eve-sde-client header' }, { head });
        return;
      }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');

      if (req.method === 'GET' || req.method === 'HEAD') {
        const action = url.searchParams.get('action') ?? 'status';
        const payload = { id: url.searchParams.get('id') ?? undefined };
        const value = await dispatch(guard, action, payload);
        send(res, 200, { ok: true, action, value }, { head });
        return;
      }

      if (req.method !== 'POST') {
        send(res, 405, { ok: false, error: 'method not allowed' }, { head: true });
        return;
      }

      const raw = await readBody(req);
      let payload = {};
      if (raw.trim()) {
        try {
          payload = JSON.parse(raw);
        } catch {
          send(res, 400, { ok: false, error: 'invalid JSON body' });
          return;
        }
      }
      const action = String(payload.action ?? 'status');
      const value = await dispatch(guard, action, payload);
      send(res, 200, { ok: true, action, value });
    } catch (err) {
      send(res, err?.status ?? 500, { ok: false, error: String(err?.message ?? err) }, { head });
    }
  };
}
