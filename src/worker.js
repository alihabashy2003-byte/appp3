// Cloudflare Worker: POST /api/estimate {q, g} (Google Gemini, free tier); everything else serves ./public
// Needs secret GEMINI_API_KEY. Optional: KV binding RL (daily limit per IP), vars MODEL, DAILY_LIMIT.
async function estimate(request, env) {
  const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });
  try {
    if (!env.GEMINI_API_KEY) return J({ error: 'missing GEMINI_API_KEY' }, 500);
    if (env.RL) {
      const ip = request.headers.get('CF-Connecting-IP') || 'x';
      const key = ip + ':' + new Date().toISOString().slice(0, 10);
      const n = +(await env.RL.get(key)) || 0;
      if (n >= (+env.DAILY_LIMIT || 30)) return J({ error: 'limit' }, 429);
      await env.RL.put(key, String(n + 1), { expirationTtl: 90000 });
    }
    const b = await request.json();
    const q = String(b.q || '').slice(0, 200).trim();
    const g = Math.min(5000, Math.max(0, +b.g || 0));
    if (!q) return J({ error: 'empty' }, 400);
    const prompt = 'Find accurate nutrition data for this food or meal: "' + q + '"' +
      (g ? '. Amount eaten: ' + g + ' g' : '. No amount given: assume one typical serving') +
      '. Egyptian and international foods are both common. Reply ONLY with JSON {"items":[{"name":"short name with amount","kcal":0,"p":0,"c":0,"f":0}]} giving totals for the amount eaten; p, c, f in grams, numbers only.';
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + (env.MODEL || 'gemini-3.5-flash-lite') + ':generateContent';
    const call = (tools) => fetch(url, {
      method: 'POST',
      headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], ...(tools ? { tools: [{ google_search: {} }] } : {}) })
    });
    let r = await call(true);
    if (!r.ok) r = await call(false); // free tier may not allow web search: fall back to the model's own knowledge
    if (!r.ok) return J({ error: 'upstream ' + r.status, detail: (await r.text()).slice(0, 300) }, 502);
    const d = await r.json();
    const text = ((d.candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join('');
    const o = JSON.parse(text.match(/\{[\s\S]*\}/)[0]);
    const items = (o.items || []).slice(0, 8).map(i => ({ name: String(i.name).slice(0, 80), kcal: +i.kcal || 0, p: +i.p || 0, c: +i.c || 0, f: +i.f || 0 }));
    return J({ items });
  } catch (e) { return J({ error: 'fail', detail: String(e).slice(0, 200) }, 500); }
}

export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    if (u.pathname === '/api/estimate') {
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      return estimate(request, env);
    }
    return env.ASSETS.fetch(request);
  }
};
