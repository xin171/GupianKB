// Cloudflare Worker：看板行情代理
//
// 环境变量 / Secret：
//   PROXY_KEY        （必填，Secret）与前端 X-Proxy-Key 一致的暗号
//   ALLOWED_ORIGINS  （可选，Variable）逗号分隔的白名单，默认 https://xin171.github.io
//   ASHARE_API_KEY   （可选，Secret）转发给 api.ashareapi.com 的 X-API-Key
//
// 可选绑定：
//   RATE_LIMITER     速率限制绑定，未绑定时自动跳过
//
// 请求链：CORS 预检 → Origin 白名单 → 速率限制 → X-Proxy-Key → 转发 /v1/*

const DEFAULT_ALLOWED_ORIGINS = ['https://xin171.github.io'];

function parseOrigins(value) {
  const raw = String(value || '').trim();
  if (!raw) return DEFAULT_ALLOWED_ORIGINS;
  return raw.split(',').map(s => s.trim()).filter(Boolean);
}

function corsHeaders(origin, allowed) {
  const headers = { 'Vary': 'Origin' };
  if (allowed) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, X-Proxy-Key';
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

    // 第四层：暗号校验
    if (!env.PROXY_KEY) {
      return json({ error: 'Worker 未配置 PROXY_KEY' }, 500, cors);
    }
    if (request.headers.get('X-Proxy-Key') !== env.PROXY_KEY) {
      return json({ error: 'Forbidden' }, 403, cors);
    }

    // 只允许 GET /v1/*
    const url = new URL(request.url);
    if (request.method !== 'GET') {
      return json({ error: 'Method Not Allowed' }, 405, cors);
    }
    if (!url.pathname.startsWith('/v1/')) {
      return json({ error: 'Not Found' }, 404, cors);
    }

    // 转发到 ashareapi
    const upstreamUrl = `https://api.ashareapi.com${url.pathname}${url.search}`;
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
