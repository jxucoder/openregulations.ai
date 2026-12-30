import { reportRoute } from './reports.js';
import { byline, publicText } from '../src/lib/publicNames.js';
import { records } from './records.js';
/**
 * Cloudflare Worker - RAG Chat API
 * 
 * Handles:
 * - Chat with RAG (retrieves from Supabase, sends to Claude)
 * - Semantic search against comments
 * - Rate limiting per IP
 * 
 * Deploy: wrangler deploy
 */

// Rate limit configuration
const RATE_LIMIT = {
  MAX_REQUESTS_PER_DAY: 100,
  MAX_REQUESTS_PER_MINUTE: 10,
};

// Public read endpoints: data changes at most a few times a day
const PUBLIC_CACHE = { 'Cache-Control': 'public, max-age=300, s-maxage=900, stale-while-revalidate=3600' };

// CORS headers
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export default {
  async fetch(request, env, ctx) {
    // Pause public site requests before reading cached records. Sync runs independently.
    if (env.MAINTENANCE === 'true') {
      return Response.json({ error: 'Temporarily offline' }, {
        status: 503,
        headers: { ...CORS_HEADERS, 'Cache-Control': 'no-store', 'Retry-After': '3600' },
      });
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (['/reports', '/daily.xml', '/ask'].includes(path)) return reportRoute(request, env);
      if (path === '/records' && request.method === 'GET') return records(request, env, ctx);
      // Only expose the mirror and its status during the development launch.
      // Legacy model calls and unreviewed HTML predate the privacy controls.
      if (env.MIRROR_ONLY === 'true' && path !== '/status')
        return jsonResponse({ error: 'Unavailable in development mode' }, 503);
      // Routes
      if (path === '/status') {
        return handleStatus(request, env);
      }
      
      if (path === '/chat' && request.method === 'POST') {
        return jsonResponse({error: 'Interactive analysis is offline'}, 503);
      }
      
      if (path === '/search' && request.method === 'POST') {
        return handleSearch(request, env);
      }
      
      if (path === '/dockets' && request.method === 'GET') {
        return handleDockets(request, env);
      }
      
      if (path === '/docket' && request.method === 'GET') {
        const docketId = url.searchParams.get('id');
        return handleDocket(docketId, env);
      }

      if (path === '/report' && request.method === 'GET') {
        const docketId = url.searchParams.get('id');
        return handleReport(docketId, env);
      }

      return jsonResponse({ error: 'Not found' }, 404);

    } catch (error) {
      console.error('Worker error:', error);
      return jsonResponse({ error: error.message || 'Internal server error' }, 500);
    }
  },
};

// ============ Supabase Helpers ============

async function supabaseQuery(env, table, query = {}) {
  const params = new URLSearchParams();
  if (query.select) params.set('select', query.select);
  if (query.filter) {
    for (const [key, value] of Object.entries(query.filter)) {
      params.set(key, value);
    }
  }
  if (query.order) params.set('order', query.order);
  if (query.limit) params.set('limit', query.limit);

  const response = await fetch(
    `${env.SUPABASE_URL}/rest/v1/${table}?${params}`,
    {
      headers: {
        'apikey': env.SUPABASE_KEY,
        'Authorization': `Bearer ${env.SUPABASE_KEY}`,
        'Content-Type': 'application/json',
      },
    }
  );

  if (!response.ok) {
    throw new Error(`Supabase error: ${response.status}`);
  }

  return response.json();
}

async function supabaseRpc(env, functionName, params = {}) {
  const response = await fetch(
    `${env.SUPABASE_URL}/rest/v1/rpc/${functionName}`,
    {
      method: 'POST',
      headers: {
        'apikey': env.SUPABASE_KEY,
        'Authorization': `Bearer ${env.SUPABASE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    }
  );

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Supabase RPC error: ${response.status} - ${text}`);
  }

  return response.json();
}

async function generateEmbedding(text, env) {
  // Use OpenAI for embeddings (or switch to Supabase Edge Function)
  const response = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'text-embedding-3-small',
      input: text.slice(0, 8000),
    }),
  });

  if (!response.ok) {
    throw new Error('Failed to generate embedding');
  }

  const data = await response.json();
  return data.data[0].embedding;
}

// ============ Route Handlers ============

async function handleStatus(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const remaining = await getRemainingRequests(ip, env);
  
  return jsonResponse({
    status: 'ok',
    remaining,
    limit: RATE_LIMIT.MAX_REQUESTS_PER_DAY,
  });
}

async function handleDockets(request, env) {
  const [dockets, analyses, reports] = await Promise.all([
    supabaseQuery(env, 'dockets', {
      select: 'id,title,agency,total_comments_at_sync,comment_end_date,last_synced_at',
      filter: { total_comments_at_sync: 'gt.0' },
      order: 'total_comments_at_sync.desc.nullslast',
      limit: '500',
    }),
    supabaseQuery(env, 'analyses', {
      select: 'docket_id,sentiment',
    }),
    supabaseQuery(env, 'reports', {
      select: 'docket_id,generated_at,report_metadata',
    }),
  ]);

  // Index analyses and reports by docket_id
  const analysisMap = {};
  for (const a of analyses) analysisMap[a.docket_id] = a;
  const reportMap = {};
  for (const r of reports) reportMap[r.docket_id] = r;

  // Merge into docket objects
  const merged = dockets.map(d => {
    const report = reportMap[d.id];
    const meta = report?.report_metadata || {};
    return {
      ...d,
      total_comments: d.total_comments_at_sync || 0,
      sentiment: analysisMap[d.id]?.sentiment || null,
      has_report: Boolean(report),
      report_generated_at: report?.generated_at || null,
      form_letter_pct: meta.form_letter_pct ?? null,
      campaign_count: meta.campaign_count ?? null,
    };
  });

  return jsonResponse({ dockets: merged }, 200, PUBLIC_CACHE);
}

async function handleDocket(docketId, env) {
  if (!docketId) {
    return jsonResponse({ error: 'Docket ID required' }, 400);
  }

  // Get docket info
  const dockets = await supabaseQuery(env, 'dockets', {
    select: '*',
    filter: { id: `eq.${docketId}` },
  });

  if (!dockets.length) {
    return jsonResponse({ error: 'Docket not found' }, 404);
  }

  // Get analysis and report in parallel
  const [analyses, reports] = await Promise.all([
    supabaseQuery(env, 'analyses', {
      select: '*',
      filter: { docket_id: `eq.${docketId}` },
    }),
    supabaseQuery(env, 'reports', {
      select: '*',
      filter: { docket_id: `eq.${docketId}` },
    }),
  ]);

  return jsonResponse({
    docket: dockets[0],
    analysis: analyses[0] || null,
    report: reports[0] || null,
  }, 200, PUBLIC_CACHE);
}

async function handleReport(docketId, env) {
  if (!docketId) {
    return jsonResponse({ error: 'Docket ID required' }, 400);
  }

  const reports = await supabaseQuery(env, 'reports', {
    select: '*',
    filter: { docket_id: `eq.${docketId}` },
  });

  if (!reports.length) {
    return jsonResponse({ error: 'Report not found' }, 404);
  }

  return jsonResponse({ report: reports[0] }, 200, PUBLIC_CACHE);
}

async function handleSearch(request, env) {
  const body = await request.json();
  const { query, docket_id, limit = 10 } = body;

  if (!query) {
    return jsonResponse({ error: 'Query required' }, 400);
  }

  // Generate embedding for query
  const embedding = await generateEmbedding(query, env);

  // Semantic search via Supabase RPC
  const results = await supabaseRpc(env, 'match_comments', {
    query_embedding: embedding,
    match_count: limit,
    filter_docket_id: docket_id || null,
  });

  return jsonResponse({ results: results.map(c => ({ ...c, author: byline(c), comment_text: publicText(c, c.comment_text), text: publicText(c, c.text) })) });
}

// ============ Rate Limiting ============

async function checkRateLimit(ip, env) {
  const key = `ratelimit:${ip}`;
  const now = Date.now();
  
  let data;
  try {
    const stored = await env.RATE_LIMIT_KV?.get(key);
    data = stored ? JSON.parse(stored) : { count: 0, resetAt: now + 86400000 };
  } catch {
    data = { count: 0, resetAt: now + 86400000 };
  }

  if (now > data.resetAt) {
    data = { count: 0, resetAt: now + 86400000 };
  }

  if (data.count >= RATE_LIMIT.MAX_REQUESTS_PER_DAY) {
    return {
      allowed: false,
      retryAfter: Math.ceil((data.resetAt - now) / 1000),
    };
  }

  return { allowed: true };
}

async function incrementRateLimit(ip, env) {
  const key = `ratelimit:${ip}`;
  const now = Date.now();
  
  let data;
  try {
    const stored = await env.RATE_LIMIT_KV?.get(key);
    data = stored ? JSON.parse(stored) : { count: 0, resetAt: now + 86400000 };
  } catch {
    data = { count: 0, resetAt: now + 86400000 };
  }

  if (now > data.resetAt) {
    data = { count: 1, resetAt: now + 86400000 };
  } else {
    data.count++;
  }

  try {
    await env.RATE_LIMIT_KV?.put(key, JSON.stringify(data), {
      expirationTtl: 86400,
    });
  } catch (e) {
    console.error('Rate limit update failed:', e);
  }
}

async function getRemainingRequests(ip, env) {
  const key = `ratelimit:${ip}`;
  
  try {
    const stored = await env.RATE_LIMIT_KV?.get(key);
    if (!stored) return RATE_LIMIT.MAX_REQUESTS_PER_DAY;
    
    const data = JSON.parse(stored);
    if (Date.now() > data.resetAt) return RATE_LIMIT.MAX_REQUESTS_PER_DAY;
    
    return Math.max(0, RATE_LIMIT.MAX_REQUESTS_PER_DAY - data.count);
  } catch {
    return RATE_LIMIT.MAX_REQUESTS_PER_DAY;
  }
}

// ============ Helpers ============

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
  });
}
