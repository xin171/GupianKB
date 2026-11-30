// Cloudflare Worker：看板行情代理 + D1 云端快照
//
// 环境变量 / Secret：
//   PROXY_KEY        （必填，Secret）与前端 X-Proxy-Key 一致的暗号
//   SAVE_KEY         （可选，Secret）保存看板快照的口令；未设置时回退 PROXY_KEY
//   ALLOWED_ORIGINS  （可选，Variable）逗号分隔的白名单，默认 https://xin171.github.io,https://etf5cn.localhost.cc
//   ASHARE_API_KEY   （可选，Secret）转发给 api.ashareapi.com 的 X-API-Key
//
// 可选绑定：
//   RATE_LIMITER     速率限制绑定，未绑定时自动跳过
//   DB               D1 数据库绑定，未绑定时云端快照接口返回 500
//
// 路由：
//   GET  /v1/*                       行情代理（转发到 api.ashareapi.com）
//   GET  /api/dash/history           快照列表（?syncCode=...&limit=50）
//   GET  /api/dash/history/:id       单条快照完整数据
//   POST /api/dash/save              保存快照（需 X-Save-Key）
//   POST /api/dash/clear             清空某同步码的全部快照（需 X-Save-Key）
//
// 请求链：CORS 预检 → Origin 白名单 → 速率限制 → X-Proxy-Key → 路由分发

const DEFAULT_ALLOWED_ORIGINS = ['https://xin171.github.io', 'https://etf5cn.localhost.cc'];
const MAX_SAVE_BYTES = 512 * 1024;   // 单条快照上限 512KB
const MAX_HISTORY_ROWS = 100;        // 每个看板保留的最近快照数

function parseOrigins(value) {
  const raw = String(value || '').trim();
  if (!raw) return DEFAULT_ALLOWED_ORIGINS;
  return raw.split(',').map(s => s.trim()).filter(Boolean);
}

function corsHeaders(origin, allowed) {
  const headers = { 'Vary': 'Origin' };
  if (allowed) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, X-Proxy-Key, X-Save-Key';
    headers['Access-Control-Max-Age'] = '86400';
  }
  return headers;
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers
    }
  });
}

function dbNotBound(cors) {
  return json({ error: 'Worker 未绑定 D1 数据库（DB）' }, 500, cors);
}

// 云同步码：字母/数字/下划线/短横线，1-64 位；留空时回退到看板 id
function normalizeSyncKey(value) {
  const s = String(value || '').trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(s) ? s : '';
}

// -------------------- D1：看板快照 --------------------

async function handleDashSave(request, env, cors) {
  if (request.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405, cors);
  if (!env.DB) return dbNotBound(cors);

  // 保存口令：优先 SAVE_KEY，未设置时回退 PROXY_KEY
  const expected = env.SAVE_KEY || env.PROXY_KEY;
  const provided = request.headers.get('X-Save-Key') || '';
  if (!expected || provided !== expected) return json({ error: '保存口令错误' }, 403, cors);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求体不是有效 JSON' }, 400, cors); }

  const dash = body && body.dashboard;
  if (!dash || typeof dash !== 'object' || Array.isArray(dash)) {
    return json({ error: '缺少 dashboard 对象' }, 400, cors);
  }
  // 优先用云同步码，留空时回退到看板 id（兼容旧数据）
  const syncKey = normalizeSyncKey(body && body.syncCode) || normalizeSyncKey(dash.id);
  if (!syncKey) return json({ error: 'syncCode 无效（仅允许字母、数字、_、-，1-64 位）' }, 400, cors);
  const dashboardName = String(dash.name || '').slice(0, 100);

  const payload = JSON.stringify(dash);
  if (payload.length > MAX_SAVE_BYTES) {
    return json({ error: `看板数据过大（超过 ${Math.round(MAX_SAVE_BYTES / 1024)}KB）` }, 413, cors);
  }

  const createdAt = new Date().toISOString();

  try {
    const res = await env.DB
      .prepare('INSERT INTO dashboard_snapshots (dashboard_id, dashboard_name, created_at, payload, payload_size) VALUES (?, ?, ?, ?, ?)')
      .bind(syncKey, dashboardName, createdAt, payload, payload.length)
      .run();

    // 每个同步码只保留最近 MAX_HISTORY_ROWS 条
    await env.DB
      .prepare(`DELETE FROM dashboard_snapshots
                 WHERE dashboard_id = ?
                   AND id <= (SELECT id FROM dashboard_snapshots
                               WHERE dashboard_id = ?
                               ORDER BY id DESC
                               LIMIT 1 OFFSET ?)`)
      .bind(syncKey, syncKey, MAX_HISTORY_ROWS)
      .run();

    const newId = res && res.meta ? res.meta.last_row_id : null;
    return json({ ok: true, id: newId, createdAt }, 201, cors);
  } catch (e) {
    return json({ error: '写入 D1 失败：' + ((e && e.message) || 'unknown') }, 500, cors);
  }
}

async function handleDashHistory(url, env, cors) {
  if (!env.DB) return dbNotBound(cors);

  // 兼容旧参数名 dashboardId
  const syncKey = normalizeSyncKey(url.searchParams.get('syncCode')) || normalizeSyncKey(url.searchParams.get('dashboardId'));
  if (!syncKey) return json({ error: '缺少有效的 syncCode 参数' }, 400, cors);

  let limit = parseInt(url.searchParams.get('limit') || '50', 10);
  if (!isFinite(limit) || limit < 1) limit = 50;
  if (limit > 200) limit = 200;

  try {
    const { results } = await env.DB
      .prepare(`SELECT id, dashboard_id, dashboard_name, created_at, payload_size
                  FROM dashboard_snapshots
                 WHERE dashboard_id = ?
                 ORDER BY id DESC
                 LIMIT ?`)
      .bind(syncKey, limit)
      .all();

    const items = (results || []).map(r => ({
      id: r.id,
      dashboardId: r.dashboard_id,
      name: r.dashboard_name,
      createdAt: r.created_at,
      payloadSize: r.payload_size
    }));
    return json({ items }, 200, cors);
  } catch (e) {
    return json({ error: '读取 D1 失败：' + ((e && e.message) || 'unknown') }, 500, cors);
  }
}

async function handleDashSnapshot(snapshotId, env, cors) {
  if (!env.DB) return dbNotBound(cors);

  const id = parseInt(snapshotId, 10);
  if (!isFinite(id) || id <= 0) return json({ error: '快照 id 无效' }, 400, cors);

  try {
    const row = await env.DB
      .prepare('SELECT id, dashboard_id, dashboard_name, created_at, payload FROM dashboard_snapshots WHERE id = ?')
      .bind(id)
      .first();
    if (!row) return json({ error: '快照不存在' }, 404, cors);

    let dashboard;
    try { dashboard = JSON.parse(row.payload); }
    catch (e) { return json({ error: '快照数据损坏' }, 500, cors); }

    return json({
      id: row.id,
      dashboardId: row.dashboard_id,
      name: row.dashboard_name,
      createdAt: row.created_at,
      dashboard
    }, 200, cors);
  } catch (e) {
    return json({ error: '读取 D1 失败：' + ((e && e.message) || 'unknown') }, 500, cors);
  }
}

async function handleDashClear(request, env, cors) {
  if (request.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405, cors);
  if (!env.DB) return dbNotBound(cors);

  const expected = env.SAVE_KEY || env.PROXY_KEY;
  const provided = request.headers.get('X-Save-Key') || '';
  if (!expected || provided !== expected) return json({ error: '保存口令错误' }, 403, cors);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求体不是有效 JSON' }, 400, cors); }

  const syncKey = normalizeSyncKey(body && body.syncCode);
  if (!syncKey) return json({ error: 'syncCode 无效' }, 400, cors);

  try {
    const res = await env.DB
      .prepare('DELETE FROM dashboard_snapshots WHERE dashboard_id = ?')
      .bind(syncKey)
      .run();
    const deleted = (res && res.meta && Number(res.meta.changes)) || 0;
    return json({ ok: true, deleted }, 200, cors);
  } catch (e) {
    return json({ error: '删除 D1 数据失败：' + ((e && e.message) || 'unknown') }, 500, cors);
  }
}

export default {
  async fetch(request, env) {
    const allowedOrigins = parseOrigins(env.ALLOWED_ORIGINS);
    const origin = request.headers.get('Origin');
    const originAllowed = !!origin && (allowedOrigins.includes('*') || allowedOrigins.includes(origin));
    const cors = corsHeaders(origin, originAllowed);

    // 第一层：CORS 预检
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    // 第二层：Origin 白名单（没有 Origin 的 curl 等请求继续走暗号校验）
    if (origin && !originAllowed) {
      return json({ error: 'Origin not allowed' }, 403, cors);
    }

    // 第三层：速率限制兜底（未绑定 RATE_LIMITER 时跳过）
    if (env.RATE_LIMITER && typeof env.RATE_LIMITER.limit === 'function') {
      try {
        const ip = request.headers.get('cf-connecting-ip') || 'unknown';
        const { success } = await env.RATE_LIMITER.limit({ key: ip });
        if (!success) return json({ error: 'Too Many Requests' }, 429, cors);
      } catch (e) {
        // 限流绑定异常时不影响主流程
      }
    }

    // 第四层：暗号校验（所有接口共用 PROXY_KEY）
    if (!env.PROXY_KEY) {
      return json({ error: 'Worker 未配置 PROXY_KEY' }, 500, cors);
    }
    if (request.headers.get('X-Proxy-Key') !== env.PROXY_KEY) {
      return json({ error: 'Forbidden' }, 403, cors);
    }

    // 第五层：路由分发
    const url = new URL(request.url);
    const path = url.pathname;

    // D1 看板快照接口（与行情同域，放在 /v1 代理之前）
    if (path === '/api/dash/save') {
      return handleDashSave(request, env, cors);
    }
    if (path === '/api/dash/clear') {
      return handleDashClear(request, env, cors);
    }
    if (path === '/api/dash/history') {
      if (request.method !== 'GET') return json({ error: 'Method Not Allowed' }, 405, cors);
      return handleDashHistory(url, env, cors);
    }
    if (path.startsWith('/api/dash/history/')) {
      if (request.method !== 'GET') return json({ error: 'Method Not Allowed' }, 405, cors);
      return handleDashSnapshot(path.slice('/api/dash/history/'.length), env, cors);
    }

    // 行情代理：只允许 GET /v1/*
    if (request.method !== 'GET') {
      return json({ error: 'Method Not Allowed' }, 405, cors);
    }
    if (!path.startsWith('/v1/')) {
      return json({ error: 'Not Found' }, 404, cors);
    }

    const upstreamUrl = `https://api.ashareapi.com${path}${url.search}`;
    const headers = { 'Accept': 'application/json' };
    if (env.ASHARE_API_KEY) headers['X-API-Key'] = env.ASHARE_API_KEY;

    try {
      const upstream = await fetch(upstreamUrl, { method: 'GET', headers });
      const body = await upstream.text();
      return new Response(body, {
        status: upstream.status,
        headers: {
          'Content-Type': upstream.headers.get('Content-Type') || 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          ...cors
        }
      });
    } catch (e) {
      return json({ error: (e && e.message) ? e.message : 'Upstream request failed' }, 502, cors);
    }
  }
};
