import { storage } from './records.js';
import { metrics, urlFor } from '../src/lib/metrics.js';
import { esc } from '../src/lib/format.js';

const origin = 'https://openregulations.ai';
const headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
const fail = (status) =>
  Response.json({ error: 'Report service unavailable' }, { status, headers });
const publicHeaders = { ...headers, 'Cache-Control': 'public, max-age=300' };
const valid = (day, id) =>
  (!day || /^\d{4}-\d{2}-\d{2}$/.test(day)) && (!id || /^[\w.-]{2,100}$/.test(id));

async function load(env, day, daily = false) {
  const read = storage(env);
  if (day) {
    try {
      return { ...(await read('editions/' + day + '.gz')), frozen: true };
    } catch (e) {
      if (e.message !== 'manifest-404' && e.message !== 'manifest-400') throw e;
    }
  }
  try {
    return daily && !day
      ? { ...(await read('daily-report.gz')), frozen: true }
      : await read('live-report.gz');
  } catch {
    const r = await fetch(origin + '/report.json', { redirect: 'manual' });
    if (!r.ok) throw Error();
    return { ...(await r.json()), fallback: true };
  }
}

export function feed(data, id) {
  const items = data.days
    .filter((d) => d <= data.edition)
    .slice(-7)
    .reverse()
    .map((day) => {
      const { total, ranked } = metrics(data, id, day);
      if (!total) return '';
      const link = esc(origin + urlFor(day, id));
      return `<item><title>${day} · ${total} postings</title><link>${link}</link><guid>${link}</guid><pubDate>${new Date(day + 'T23:59:59Z').toUTCString()}</pubDate><description>${esc(
        ranked
          .slice(0, 3)
          .map((r) => r.title + ' (' + r.n + ')')
          .join(' · '),
      )}</description></item>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>OpenRegulations Daily · ${esc(id || 'All dockets')}</title><link>${origin}/daily</link><description>Public comments by UTC posting date. Counts include repeated text.</description>${items}</channel></rss>`;
}

export async function reportRoute(request, env) {
  try {
    const u = new URL(request.url);
    const id = u.searchParams.get('docket') || '',
      day = u.searchParams.get('date') || '';
    if (!valid(day, id)) return fail(400);
    if (request.method === 'GET' && u.pathname !== '/ask') {
      const data = await load(env, day, u.pathname === '/daily.xml' || u.searchParams.has('daily'));
      if (u.pathname === '/daily.xml')
        return new Response(feed(data, id), {
          headers: { ...publicHeaders, 'Content-Type': 'application/rss+xml; charset=utf-8' },
        });
      const geminiConfigured = Boolean(
        env.AI_GATEWAY_API_KEY &&
        env.ASK_LIMIT &&
        !/\s/.test(env.AI_GATEWAY_API_KEY) &&
        !env.AI_GATEWAY_BASE_URL,
      );
      return Response.json({ ...data, geminiConfigured }, { headers: publicHeaders });
    }
    if (request.method !== 'POST' || u.pathname !== '/ask') return fail(405);
    const key = env.AI_GATEWAY_API_KEY;
    if (!key || /\s/.test(key) || !env.ASK_LIMIT || env.AI_GATEWAY_BASE_URL) return fail(503);
    const authorization = request.headers.get('Authorization') || '';
    if (!/^Bearer [\w.-]+$/.test(authorization)) return fail(401);
    const auth = await fetch(env.SUPABASE_URL + '/auth/v1/user', {
      headers: { authorization, apikey: env.INDEX_STORAGE_KEY },
      redirect: 'manual',
    });
    if (!auth.ok) return fail(401);
    const user = await auth.json();
    if (!user.id || !user.email_confirmed_at) return fail(403);
    if (!(await env.ASK_LIMIT.limit({ key: user.id })).success) return fail(429);
    if (Number(request.headers.get('Content-Length') || Infinity) > 4096) return fail(413);
    const { question, revision } = await request.json();
    if (typeof question !== 'string' || !question.trim() || question.length > 400) return fail(400);
    const data = await load(env, day);
    if (data.updatedAt !== revision) return fail(409);
    const { timeline, ranked } = metrics(data, id, day || undefined);
    // Only numeric facts and public IDs leave the server. No names, bodies,
    // account identifiers, attachments, saved records or prior chats.
    const facts = {
      scope: id || 'all dockets',
      timeline,
      top: ranked.slice(0, 5).map(({ id, n, previous }) => ({ id, n, previous })),
    };
    const answer = await gemini(key, question, facts);
    return Response.json({ answer }, { headers });
  } catch {
    return fail(503);
  }
}

export async function gemini(key, question, facts) {
  const clean = question.replace(
    /[\w.+-]+@[\w.-]+|https?:\/\/\S+|(?:\+?\d[() .-]*){7,}/gi,
    '[removed]',
  );
  const r = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(20000),
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'google/gemini-3.1-flash-lite',
      max_tokens: 600,
      providerOptions: { gateway: { zeroDataRetention: true, disallowPromptTraining: true } },
      messages: [
        {
          role: 'system',
          content:
            'Answer in the question language, plain text under 100 words. Use only supplied UTC public posting counts. Cite dates and docket IDs when available. These are submissions including duplicates, never unique people, opinions or votes. Decline unrelated or unsupported questions. Never repeat private information or include links.',
        },
        { role: 'user', content: JSON.stringify({ facts, question: clean }) },
      ],
    }),
  });
  if (!r.ok) throw Error();
  const choice = (await r.json()).choices?.[0];
  if (
    choice?.finish_reason !== 'stop' ||
    typeof choice.message?.content !== 'string' ||
    !choice.message.content.trim()
  )
    throw Error();
  return choice.message.content;
}
