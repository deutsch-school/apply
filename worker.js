// Cloudflare Worker: arizalarni saqlaydi va admin panelga beradi.
// SOZLASH (Workers → Settings):
//   Bindings → KV namespace:  nomi  APPS  (Storage & Databases → KV da yarating va bog'lang)
//   Variables and Secrets:    ADMIN_PASSWORD (Secret) — admin panel paroli (uzun va qiyin bo'lsin)
//   ALLOWED_ORIGIN (Text, ixtiyoriy) — sayt manzili, masalan https://sizning-sayt.uz

const MAX = { ism: 60, tel: 20, sinf: 20, daraja: 30, viloyat: 30, yotoqxona: 20 };
const SINF = ["5","6","7","8","9","10","11","Bitirganman"];
const DARAJA = ["Boshlang’ich (0)","A1","A2","B1","B2"];
const YOT = ["Ha, kerak","Yo’q"];
const STATUS = ["new","called","enrolled","rejected"];

const cors = env => ({
  "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
});
const json = (obj, status, env) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", ...cors(env) } });
const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n);

async function same(a, b) {            // parolni bir xil vaqtda solishtirish
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  const A = new Uint8Array(x), B = new Uint8Array(y);
  let d = 0; for (let i = 0; i < A.length; i++) d |= A[i] ^ B[i];
  return d === 0;
}
async function authed(req, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const h = req.headers.get("Authorization") || "";
  const pass = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (await same(pass, env.ADMIN_PASSWORD)) return true;
  await new Promise(r => setTimeout(r, 700));   // parol terishni sekinlashtirish
  return false;
}
async function readJson(req) { try { return JSON.parse(await req.text()); } catch { return null; } }

async function listAll(env) {
  const items = []; let cursor;
  do {
    const page = await env.APPS.list({ prefix: "app:", cursor });
    const vals = await Promise.all(page.keys.map(k => env.APPS.get(k.name, "json")));
    vals.forEach(v => v && items.push(v));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return items.sort((a, b) => b.ts - a.ts);
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(env) });
    if (!env.APPS) return json({ ok: false, error: "config" }, 500, env);
    const path = new URL(req.url).pathname.replace(/\/+$/, "") || "/";

    // ---------- admin ----------
    if (path.startsWith("/admin")) {
      if (!(await authed(req, env))) return json({ ok: false, error: "auth" }, 401, env);
      if (path === "/admin/list" && req.method === "GET") return json({ ok: true, items: await listAll(env) }, 200, env);
      if (req.method === "POST" && (path === "/admin/update" || path === "/admin/delete")) {
        const d = await readJson(req);
        if (!d || !/^[\w-]{5,60}$/.test(String(d.id || ""))) return json({ ok: false, error: "id" }, 400, env);
        const key = "app:" + d.id;
        if (path === "/admin/delete") { await env.APPS.delete(key); return json({ ok: true }, 200, env); }
        const cur = await env.APPS.get(key, "json");
        if (!cur) return json({ ok: false, error: "notfound" }, 404, env);
        if (d.status !== undefined) { if (!STATUS.includes(d.status)) return json({ ok: false, error: "status" }, 400, env); cur.status = d.status; }
        if (d.note !== undefined) cur.note = clean(d.note, 300);
        await env.APPS.put(key, JSON.stringify(cur));
        return json({ ok: true, item: cur }, 200, env);
      }
      return json({ ok: false, error: "route" }, 404, env);
    }

    // ---------- sayt formasi ----------
    if (req.method !== "POST") return json({ ok: false, error: "method" }, 405, env);
    const d = await readJson(req);
    if (!d) return json({ ok: false, error: "json" }, 400, env);
    if (d.website) return json({ ok: true }, 200, env);                 // spam tuzog'i

    const f = {};
    for (const k of Object.keys(MAX)) f[k] = clean(d[k], MAX[k]);
    const digits = f.tel.replace(/\D/g, "");
    if (f.ism.length < 3 || !f.ism.includes(" ") || !/^998\d{9}$/.test(digits) ||
        !SINF.includes(f.sinf) || !DARAJA.includes(f.daraja) || !YOT.includes(f.yotoqxona) || !f.viloyat)
      return json({ ok: false, error: "invalid" }, 400, env);

    const ts = Date.now();
    const id = ts + "-" + Math.random().toString(36).slice(2, 7);
    const rec = { id, ts, ...f, tel: "+" + digits.replace(/(\d{3})(\d{2})(\d{3})(\d{2})(\d{2})/, "$1 $2 $3 $4 $5"), status: "new", note: "" };
    await env.APPS.put("app:" + id, JSON.stringify(rec));
    return json({ ok: true }, 200, env);
  },
};
