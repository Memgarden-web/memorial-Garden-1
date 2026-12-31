// Sweet Solace API — Netlify Function + Netlify Blobs
// Auth: email + scrypt-hashed password, signed HttpOnly cookies
// Email: Resend (welcome, password-reset, tribute notifications)
import crypto from "node:crypto";
import { promisify } from "node:util";
const scrypt = promisify(crypto.scrypt);

const SEED = new Set(["bruce-warburton","richard-john-parrott","francis-zvomuya","nguby-naz-ngu","jinny-henson","margaret-ellis","theodore-p-hill","claire-bennett"]);
const CATS = new Set(["Family","Veteran","Community hero","Child loss","Pet loss"]);
const MAXIMG = 400_000, DAY = 864e5, PAGE = 24;
const API_VERSION = 2;
const hex = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const rid = (n = 4) => crypto.randomBytes(n).toString("hex");

// ---- Host Garden passcode ----
// Each memorial gets one stable Host passcode (MEM-XXXX). It is derived with
// an HMAC so the Sweet Solace dashboard and the Memorial Garden site always
// agree on the same code without storing or syncing it. Set the SAME
// GARDEN_PASSCODE_SECRET in both Netlify sites to make the code private and
// unguessable; with no env var both sites fall back to the built-in default.
const GARDEN_PASSCODE_FALLBACK = "sweet-solace-garden-host-2026";
const gardenMac = (memorialId, secret) => crypto.createHmac("sha256", secret)
  .update("garden-host:" + String(memorialId))
  .digest("hex")
  .toUpperCase();
// Full-length token used server-to-server by the Garden. It exists only when
// the shared secret is configured, so a private memorial can never be read
// with a token derived from the public fallback.
const gardenTokenFor = (memorialId) => {
  const secret = (process.env.GARDEN_PASSCODE_SECRET || "").trim();
  return secret ? gardenMac(memorialId, secret) : "";
};
const gardenPasscodeFor = (memorialId) =>
  "MEM-" + (gardenTokenFor(memorialId) || gardenMac(memorialId, GARDEN_PASSCODE_FALLBACK)).slice(0, 4);

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (m, s = 400) => new HttpError(s, m);

// ---- email via Resend ----
async function sendEmail({ to, subject, html, attachments }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) { console.warn("RESEND_API_KEY not set — skipping email"); return; }
  const from = process.env.RESEND_FROM || "Sweet Solace <noreply@sweetsolace.com>";
  const payload = { from, to, subject, html };
  if (Array.isArray(attachments) && attachments.length) {
    payload.attachments = attachments.map(a => ({
      filename: a.filename || "attachment.pdf",
      content: a.content, // base64-encoded string
    }));
  }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) console.error("Resend error", r.status, await r.text().catch(() => ""));
}

const emailBase = (body) => `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  body{font-family:Inter,system-ui,sans-serif;background:#f0f9ff;margin:0;padding:32px 16px}
  .card{background:#fff;border-radius:16px;max-width:520px;margin:0 auto;padding:40px;box-shadow:0 2px 16px rgba(14,165,233,.1)}
  h1{color:#0c4a6e;font-size:22px;margin:0 0 16px} p{color:#334155;line-height:1.6;margin:8px 0}
  .btn{display:inline-block;background:#0ea5e9;color:#fff!important;text-decoration:none;padding:14px 28px;border-radius:10px;font-weight:700;margin:20px 0}
  .footer{text-align:center;color:#94a3b8;font-size:12px;margin-top:24px}
  .dove{font-size:36px;text-align:center;margin-bottom:16px}
</style></head><body><div class="card"><div class="dove">🕊️</div>${body}<div class="footer">Sweet Solace · Making memories last forever<br>If you didn't request this, you can safely ignore it.</div></div></body></html>`;

const welcomeEmail = (name, id, origin) => sendEmail({
  to: name,
  subject: "Your memorial is live on Sweet Solace",
  html: emailBase(`<h1>Your memorial is live 🕊️</h1>
    <p>Thank you for creating a memorial on Sweet Solace. It's already online and ready to share with family and friends.</p>
    <a class="btn" href="${origin}/${id}/about">View memorial</a>
    <p>You can manage your memorial — add photos, edit the story, moderate tributes — from your account page.</p>
    <a class="btn" href="${origin}/admin/${id}" style="background:#0c4a6e">Manage memorial</a>
    <p>Share the link with everyone who loved them.</p>`),
});

const tributeEmail = (ownerEmail, tributerName, memName, msg, memId, origin) => sendEmail({
  to: ownerEmail,
  subject: `${tributerName} left a tribute for ${memName}`,
  html: emailBase(`<h1>A new tribute was left</h1>
    <p><strong>${tributerName}</strong> wrote a tribute on the memorial for <strong>${memName}</strong>:</p>
    <blockquote style="border-left:4px solid #0ea5e9;padding-left:16px;color:#475569;font-style:italic;margin:16px 0">${msg.replace(/</g,"&lt;")}</blockquote>
    <a class="btn" href="${origin}/${memId}/tributes">View tributes</a>
    <p>You can manage or moderate tributes from the memorial's admin page.</p>`),
});

// Co-editor invitation email — sent when a memorial owner invites someone
// to co-edit their memorial. The invitee clicks the link, signs in (or signs
// up) with the invited email, and the memorial appears in their My Memorials.
const coEditorInviteEmail = (toEmail, ownerEmail, memName, origin) => sendEmail({
  to: toEmail,
  subject: `${ownerEmail} invited you to co-edit a memorial on Sweet Solace`,
  html: emailBase(`<h1>You've been invited to co-edit a memorial 🌿</h1>
    <p><strong>${ownerEmail}</strong> has invited you to help manage the memorial for <strong>${memName}</strong> on Sweet Solace.</p>
    <p>As a co-editor, you can add and manage photos, videos, timeline moments, edit the life story, and moderate tributes.</p>
    <p>To get started, sign in (or create an account) using this email address: <strong>${toEmail}</strong></p>
    <a class="btn" href="${origin}/signin">Sign in to Sweet Solace</a>
    <p>If you don't have an account yet, you can create one by signing up with this email. The memorial will appear in your "My Memorials" list automatically.</p>
    <p style="font-size:12px;color:#94a3b8;margin-top:16px">If you weren't expecting this invitation, you can safely ignore this email.</p>`),
});

const resetEmail = (toEmail, token, origin) => sendEmail({
  to: toEmail,
  subject: "Reset your Sweet Solace password",
  html: emailBase(`<h1>Reset your password</h1>
    <p>We received a request to reset the password for your Sweet Solace account.</p>
    <a class="btn" href="${origin}/reset-password?token=${token}">Reset password</a>
    <p>This link expires in <strong>1 hour</strong>. If you didn't request this, you can safely ignore this email — your password won't change.</p>`),
});

// Contact form submission — sends to the site owner (or CONTACT_TO_EMAIL if set).
// Bypasses Netlify Forms entirely (which is fragile on SPAs) and uses Resend
// directly, which is already configured and working for password resets and
// tribute notifications.
const contactEmail = ({ fromName, fromEmail, message }) => {
  const to = (process.env.CONTACT_TO_EMAIL || process.env.SITE_OWNER_EMAIL || "admin@kwickbiz.biz").trim();
  const safeFrom = String(fromName || "Someone").replace(/[<>&"]/g, "");
  const safeEmail = String(fromEmail || "unknown@example.com").replace(/[<>&"]/g, "");
  const safeMsg = String(message || "").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return sendEmail({
    to,
    replyTo: safeEmail,
    subject: `New contact message from ${safeFrom}`,
    html: emailBase(`<h1>New contact message</h1>
      <p><strong>From:</strong> ${safeFrom} &lt;${safeEmail}&gt;</p>
      <p><strong>Message:</strong></p>
      <blockquote style="border-left:4px solid #0ea5e9;padding-left:16px;color:#475569;font-style:italic;margin:16px 0;white-space:pre-wrap">${safeMsg}</blockquote>
      <p class="text-xs text-slate-400">Reply directly to this email to respond to ${safeFrom}.</p>`),
  });
};

export function createHandler(getStore) {
  const db = () => getStore({ name: "sweetsolace", consistency: "strong" });
  const im = () => getStore({ name: "sweetsolace-img", consistency: "strong" });

  const J = (o, status = 200, extra = {}) =>
    new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*", ...extra } });

  // ---- sessions ----
  const secret = () => {
    const s = process.env.SESSION_SECRET;
    if (!s || s.length < 32) throw bad("Server is not configured (SESSION_SECRET missing).", 500);
    return s;
  };
  const mac = (b) => crypto.createHmac("sha256", secret()).update(b).digest("base64url");
  const sign = (p) => { const b = Buffer.from(JSON.stringify(p)).toString("base64url"); return b + "." + mac(b); };
  const verify = (t) => {
    if (!t) return null;
    const [b, sig] = t.split(".");
    if (!b || !sig) return null;
    const x = Buffer.from(mac(b)), y = Buffer.from(sig);
    if (x.length !== y.length || !crypto.timingSafeEqual(x, y)) return null;
    try { const p = JSON.parse(Buffer.from(b, "base64url").toString()); return p.exp > Date.now() ? p : null; } catch { return null; }
  };
  const getUser = (req) => {
    const c = (req.headers.get("cookie") || "").split(";").map((s) => s.trim()).find((s) => s.startsWith("ss="));
    return c ? verify(c.slice(3)) : null;
  };
  const setCookie = (v, age) => ({ "Set-Cookie": `ss=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}` });

  // ---- rate limiting ----
  async function gate(key, max, win) {
    const k = "rl/" + hex(key), now = Date.now();
    const r = await db().get(k, { type: "json" });
    const cur = r && now - r.t < win ? r : { n: 0, t: now };
    if (cur.n >= max) throw bad("Too many attempts. Please try again later.", 429);
    cur.n++;
    await db().setJSON(k, cur);
    return k;
  }

  // ---- helpers ----
  const okId = (s) => /^[a-z0-9-]{1,90}$/.test(s || "");
  const getRec = async (id) => (okId(id) ? db().get("m/" + id, { type: "json" }) : null);
  const str = (v, max, min = 0) => {
    const s = typeof v === "string" ? v.trim() : "";
    if (s.length < min || s.length > max) throw bad("Invalid text length.");
    return s;
  };
  const yr = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1000 || n > 2100) throw bad("Invalid year."); return n; };
  const pub = (r, me) => ({ id: r.id, name: r.name, b: r.b, d: r.d, cat: r.cat, story: r.story, pic: r.pv ? `/api/img/${r.id}/pic?v=${r.pv}` : "", accentColor: r.accentColor || "", mine: !!(me && r.owner === me.e), coEditor: !!(me && Array.isArray(r.coEditors) && r.coEditors.includes(me.e)), music: r.music||"", musicOn: !!r.musicOn, musicVolume: typeof r.musicVolume === "number" ? r.musicVolume : 0.25, isPrivate: !!r.isPrivate, tributeMode: r.tributeMode||"open", videos: Array.isArray(r.videos) ? r.videos : [], coEditors: Array.isArray(r.coEditors) ? r.coEditors : [] });
  // Look up the signed-in user's plan (free / lifetime / family).
  const userPlan = async (email) => {
    if (!email) return "free";
    const u = await db().get("u/" + hex(email.toLowerCase()), { type: "json" });
    return (u && u.plan) || "free";
  };
  // Plan limits for memorial creation.
  const PLAN_MEMORIAL_LIMITS = { free: 1, lifetime: 1, family: 5 };
  // Check if a plan is paid (lifetime or family).
  const isPaidPlan = (plan) => plan === "lifetime" || plan === "family";
  // owned() — primary owner OR co-editor. Returns the memorial record.
  // `opts.primaryOnly` — when true, only the primary owner passes (used for
  // deleting the memorial and managing co-editors).
  const owned = async (id, me, opts = {}) => {
    if (!me) throw bad("Please sign in.", 401);
    const r = await getRec(id);
    if (!r) throw bad("Not found.", 404);
    const isPrimary = r.owner === me.e;
    const isCoEditor = !isPrimary && Array.isArray(r.coEditors) && r.coEditors.includes(me.e);
    if (!isPrimary && !isCoEditor) throw bad("You do not have access to this memorial.", 403);
    if (opts.primaryOnly && !isPrimary) throw bad("Only the memorial owner can do this.", 403);
    return r;
  };
  const saveRec = (r) => db().setJSON("m/" + r.id, r);
  const stats = async (id) => (await db().get("s/" + id, { type: "json" })) || { c: 0, v: 0 };
  async function tributes(id) {
    const { blobs } = await db().list({ prefix: `t/${id}/` });
    const all = await Promise.all(blobs.slice(0, 300).map((b) => db().get(b.key, { type: "json" }).then((t) => t && { k: b.key.split("/").pop(), n: t.n, m: t.m, pending: !!t.pending })));
    return all.filter(Boolean).sort((a, b) => parseInt(b.k) - parseInt(a.k)).slice(0, 200);
  }
  function decodeImg(durl) {
    const mt = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(durl || "");
    if (!mt) throw bad("Unsupported image.");
    const buf = Buffer.from(mt[2], "base64");
    if (buf.length > MAXIMG) throw bad("Image too large.", 413);
    const h = buf.subarray(0, 12), t = mt[1];
    const ok = (t === "jpeg" && h[0] === 0xff && h[1] === 0xd8) || (t === "png" && h.subarray(0, 4).toString("hex") === "89504e47") || (t === "webp" && h.subarray(0, 4).toString() === "RIFF" && h.subarray(8, 12).toString() === "WEBP");
    if (!ok) throw bad("Unsupported image.");
    return { ab: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), type: "image/" + t };
  }
  const putImg = (key, durl) => { const { ab, type } = decodeImg(durl); return im().set(key, ab, { metadata: { type } }); };

  async function removeMemorial(id) {
    const d = db(), i = im();
    await d.delete("m/" + id); await d.delete("s/" + id);
    for (const b of (await d.list({ prefix: `t/${id}/` })).blobs) await d.delete(b.key);
    for (const b of (await i.list({ prefix: id + "/" })).blobs) await i.delete(b.key);
  }

    // ---- Garden & Hall: plot/title/hall helpers (Issue 43) ----
    // Section mapping: memorial category → Garden section
    const PLOT_SECTIONS = {
      "Family":         { slug: "east-garden",     name: "East Garden",        plotPrefix: "EG" },
      "Veteran":        { slug: "veterans-garden", name: "Veterans' Garden",   plotPrefix: "VG" },
      "Community hero": { slug: "west-garden",     name: "Heroes' Garden",     plotPrefix: "HG" },
      "Child loss":     { slug: "childrens-garden",name: "Children's Garden",  plotPrefix: "CG" },
      "Pet loss":       { slug: "pet-garden",      name: "Pet Garden",         plotPrefix: "PG" },
    };
    const PLOT_TIERS = {
      basic:   { name: "Basic Plot",      priceCents: 1900,  size: "1x1" },
      premium: { name: "Premium Plot",   priceCents: 4900,  size: "1x1" },
      estate:  { name: "Estate Plot",     priceCents: 14900, size: "2x2" },
      memorial:{ name: "Memorial Estate", priceCents: 39900, size: "3x3" },
    };

    async function getPlot(id) {
      return db().get("p/" + id, { type: "json" }).catch(() => null);
    }
    async function getTitle(id) {
      return db().get("vt/" + id, { type: "json" }).catch(() => null);
    }
    async function listPlotsByOwner(email) {
      const { blobs } = await db().list({ prefix: "p/" });
      const all = (await Promise.all(blobs.map((b) => db().get(b.key, { type: "json" }).catch(() => null)))).filter(Boolean);
      return all.filter((p) => p.ownerEmail === email);
    }
    async function plotForMemorial(memId) {
      const { blobs } = await db().list({ prefix: "p/" });
      const all = (await Promise.all(blobs.map((b) => db().get(b.key, { type: "json" }).catch(() => null)))).filter(Boolean);
      return all.find((p) => p.memorialId === memId && p.status !== "released") || null;
    }

    // Auto-expand the plot pool for a section if it's running low.
    // Generates plots in sequence: e.g. east-garden-0001, east-garden-0002, ...
    async function ensurePlotPool(category, minAvailable = 10) {
      const section = PLOT_SECTIONS[category];
      if (!section) return;
      const { blobs } = await db().list({ prefix: "p/" + section.slug + "-" });
      const existing = (await Promise.all(blobs.map((b) => db().get(b.key, { type: "json" }).catch(() => null)))).filter(Boolean);
      const available = existing.filter((p) => p.status === "available" && p.tier === "basic");
      if (available.length >= minAvailable) return; // pool is fine
      // Find the highest existing plot number and add 100 more
      let maxNum = 0;
      for (const p of existing) {
        const m = p.id.match(/-(\d+)$/);
        if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
      }
      const addCount = 100;
      for (let i = 1; i <= addCount; i++) {
        const num = maxNum + i;
        const id = `${section.slug}-${num.toString().padStart(4, "0")}`;
        const plot = {
          id,
          section: section.slug,
          sectionName: section.name,
          plotNumber: num, // 6-digit display: "Plot 000001 East Garden" → use num
          tier: "basic",
          status: "available", // available | pledged | owned | released | removed
          memorialId: null,
          ownerEmail: null,
          titleId: null,
          location: { x: 50 + (num % 10) * 90, y: 50 + Math.floor(num / 10) * 90 }, // simple grid
          pledgedAt: null,
          ownedAt: null,
          releasedAt: null,
          pricePaidCents: 0,
        };
        await db().setJSON("p/" + id, plot);
      }
    }

    // Auto-assign a Basic Plot to a memorial in the appropriate section.
    // Used by the HandyPay webhook when a plan is paid, and by the retroactive admin endpoint.
    // Returns the plot record (or null if no available plot could be found/created).
    async function assignBasicPlot(memId, memorialName, category, ownerEmail, origin) {
      const section = PLOT_SECTIONS[category];
      if (!section) return null;
      await ensurePlotPool(category, 10); // make sure there's a plot to assign
      const { blobs } = await db().list({ prefix: "p/" + section.slug + "-" });
      const all = (await Promise.all(blobs.map((b) => db().get(b.key, { type: "json" }).catch(() => null)))).filter(Boolean);
      const available = all
        .filter((p) => p.status === "available" && p.tier === "basic")
        .sort((a, b) => a.plotNumber - b.plotNumber);
      if (available.length === 0) return null;
      const plot = available[0];
      plot.status = "owned";
      plot.memorialId = memId;
      plot.memorialName = memorialName;
      plot.ownerEmail = ownerEmail;
      plot.ownedAt = Date.now();
      plot.pricePaidCents = 0; // Basic Plot is included with the plan
      plot.titleId = null;
      await db().setJSON("p/" + plot.id, plot);
      // Issue the Virtual Title
      const titleId = "VT-" + new Date().getFullYear() + "-" + Date.now().toString(36).toUpperCase();
      const title = {
        titleId,
        issuedAt: Date.now(),
        ownerEmail,
        memorialName,
        memorialId: memId,
        plot: { id: plot.id, tier: plot.tier, sectionName: plot.sectionName, plotNumber: plot.plotNumber },
        hall: null,
        pricePaidCents: 0,
        valid: true,
        voidedAt: null,
      };
      await db().setJSON("vt/" + titleId, title);
      plot.titleId = titleId;
      await db().setJSON("p/" + plot.id, plot);
      return plot;
    }

    // Generate the Virtual Title certificate PDF using pdf-lib.
    // Returns a Uint8Array of the PDF bytes.
    async function generateTitlePdf(title) {
      const { PDFDocument, rgb } = await import("pdf-lib");
      const pdf = await PDFDocument.create();
      const page = pdf.addPage([595, 842]); // A4 portrait
      const helvetica = pdf.embedStandardFont("Helvetica");
      const helveticaBold = pdf.embedStandardFont("Helvetica-Bold");
      const helveticaOblique = pdf.embedStandardFont("Helvetica-Oblique");

      // Border
      page.drawRectangle({ x: 30, y: 30, width: 535, height: 782, borderColor: rgb(0.03, 0.29, 0.43), borderWidth: 3 });
      page.drawRectangle({ x: 38, y: 38, width: 519, height: 766, borderColor: rgb(0.42, 0.55, 0.62), borderWidth: 1 });

      // Header: Sweet Solace seal + title
      page.drawText("Sweet Solace", { x: 297 - helveticaBold.widthOfTextAtSize("Sweet Solace", 28) / 2, y: 750, font: helveticaBold, size: 28, color: rgb(0.03, 0.29, 0.43) });
      page.drawText("Memorial Garden — Virtual Title", { x: 297 - helvetica.widthOfTextAtSize("Memorial Garden — Virtual Title", 14) / 2, y: 720, font: helvetica, size: 14, color: rgb(0.42, 0.55, 0.62) });

      // Decorative line
      page.drawLine({ start: { x: 100, y: 700 }, end: { x: 495, y: 700 }, thickness: 0.5, color: rgb(0.42, 0.55, 0.62) });

      // Title ID
      page.drawText("Title ID", { x: 80, y: 660, font: helvetica, size: 10, color: rgb(0.42, 0.55, 0.62) });
      page.drawText(title.titleId, { x: 200, y: 660, font: helveticaBold, size: 12, color: rgb(0.03, 0.29, 0.43) });

      // Issued date
      page.drawText("Issued on", { x: 80, y: 640, font: helvetica, size: 10, color: rgb(0.42, 0.55, 0.62) });
      page.drawText(new Date(title.issuedAt).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }), { x: 200, y: 640, font: helveticaBold, size: 12, color: rgb(0.03, 0.29, 0.43) });

      // Memorial name
      page.drawText("In Loving Memory of", { x: 80, y: 580, font: helvetica, size: 10, color: rgb(0.42, 0.55, 0.62) });
      page.drawText(title.memorialName, { x: 80, y: 555, font: helveticaBold, size: 22, color: rgb(0.03, 0.29, 0.43) });

      // Plot details
      page.drawText("Plot", { x: 80, y: 500, font: helvetica, size: 10, color: rgb(0.42, 0.55, 0.62) });
      const plotDisplay = `Plot ${String(title.plot.plotNumber).padStart(6, "0")} ${title.plot.sectionName}`;
      page.drawText(plotDisplay, { x: 200, y: 500, font: helveticaBold, size: 14, color: rgb(0.03, 0.29, 0.43) });

      page.drawText("Tier", { x: 80, y: 480, font: helvetica, size: 10, color: rgb(0.42, 0.55, 0.62) });
      page.drawText(title.plot.tier.charAt(0).toUpperCase() + title.plot.tier.slice(1) + " Plot", { x: 200, y: 480, font: helveticaBold, size: 12, color: rgb(0.03, 0.29, 0.43) });

      page.drawText("Plot ID", { x: 80, y: 460, font: helvetica, size: 10, color: rgb(0.42, 0.55, 0.62) });
      page.drawText(title.plot.id, { x: 200, y: 460, font: helveticaBold, size: 12, color: rgb(0.03, 0.29, 0.43) });

      // Owner line
      page.drawText("Registered to", { x: 80, y: 410, font: helvetica, size: 10, color: rgb(0.42, 0.55, 0.62) });
      page.drawText(title.ownerEmail, { x: 200, y: 410, font: helvetica, size: 11, color: rgb(0.03, 0.29, 0.43) });

      // Verification line
      page.drawText("Verify this title at", { x: 80, y: 370, font: helvetica, size: 10, color: rgb(0.42, 0.55, 0.62) });
      const verifyUrl = `${process.env.URL || "https://sweetsolace-memorial-garden-1.netlify.app"}/title/${title.titleId}`;
      page.drawText(verifyUrl, { x: 200, y: 370, font: helvetica, size: 9, color: rgb(0.03, 0.45, 0.65) });

      // Decorative line
      page.drawLine({ start: { x: 100, y: 330 }, end: { x: 495, y: 330 }, thickness: 0.5, color: rgb(0.42, 0.55, 0.62) });

      // Body text
      const bodyLines = [
        "This Virtual Title certifies that the bearer is the registered owner of the",
        "Plot described above in the Sweet Solace Memorial Garden. The Plot is",
        "associated with the memorial named above and is maintained in perpetuity",
        "as part of the Sweet Solace Memorial Garden.",
        "",
        "This title may be verified at any time by visiting the URL above.",
        "Transfer of this title is recorded on the Sweet Solace platform.",
      ];
      let y = 290;
      for (const line of bodyLines) {
        page.drawText(line, { x: 80, y, font: helvetica, size: 10, color: rgb(0.25, 0.25, 0.25) });
        y -= 16;
      }

      // Footer
      page.drawText("Sweet Solace — Making memories last forever", { x: 297 - helveticaOblique.widthOfTextAtSize("Sweet Solace — Making memories last forever", 10) / 2, y: 100, font: helveticaOblique, size: 10, color: rgb(0.42, 0.55, 0.62) });
      page.drawText(`Issued by Sweet Solace · ${new Date().getFullYear()}`, { x: 297 - helvetica.widthOfTextAtSize(`Issued by Sweet Solace · ${new Date().getFullYear()}`, 8) / 2, y: 80, font: helvetica, size: 8, color: rgb(0.6, 0.6, 0.6) });

      return await pdf.save();
    }

    // Email the title PDF to the owner on purchase / auto-assign.
    async function emailTitlePdf(title, origin) {
      try {
        const pdfBytes = await generateTitlePdf(title);
        const pdfBase64 = Buffer.from(pdfBytes).toString("base64");
        await sendEmail({
          to: title.ownerEmail,
          subject: `Your Virtual Title for ${title.memorialName}'s Memorial Garden Plot`,
          html: emailBase(`<h1>Your Virtual Title is ready 🌿</h1><p>Thank you for being part of the Sweet Solace Memorial Garden. Your Virtual Title for <b>${title.memorialName}</b>'s memorial plot is attached to this email.</p><p><b>Plot:</b> Plot ${String(title.plot.plotNumber).padStart(6, "0")} ${title.plot.sectionName}<br><b>Title ID:</b> ${title.titleId}<br><b>Tier:</b> ${title.plot.tier.charAt(0).toUpperCase() + title.plot.tier.slice(1)} Plot</p><p>You can verify this title at any time at <a href="${origin}/title/${title.titleId}">${origin}/title/${title.titleId}</a>, and manage your plot from your <a href="${origin}/my-plots">My Plots</a> page.</p><p>With love,<br>The Sweet Solace team</p>`),
          attachments: [{ filename: `Virtual-Title-${title.titleId}.pdf`, content: pdfBase64 }],
        });
      } catch (e) {
        console.error("emailTitlePdf failed", e?.message || e);
      }
    }

  // ---- Sweet Solace network integration ----
  // The Memorial Shop (sweetsolace-shop) is the central payment hub: plan
  // upgrades, hall emblems and shop items are all paid there with a single
  // HandyPay arrangement. These helpers keep the Wall in sync with it.
  const SHOP_URL = (process.env.SHOP_URL || "https://sweetsolace-shop.netlify.app").replace(/\/$/, "");
  const bridgeSecret = () => (process.env.SHOP_BRIDGE_SECRET || process.env.HANDYPAY_WEBHOOK_SECRET || "").trim();

  // Shared plan-application logic: used by the HandyPay webhook AND by the
  // checkout-confirm endpoint (the buyer returning from the Shop checkout).
  async function applyPaidPlan(email, plan, origin) {
    if (!email || !plan) return;
    const key = "u/" + hex(email);
    const u = await db().get(key, { type: "json" });
    if (u) { u.plan = plan; u.planDate = Date.now(); await db().setJSON(key, u); }
    // Auto-assign a Basic Plot to every paid memorial this user owns that
    // doesn't already have one (Lifetime = 1, Family = up to 5).
    try {
      const { blobs: memBlobs } = await db().list({ prefix: "m/" });
      const mems = (await Promise.all(memBlobs.map((x) => db().get(x.key, { type: "json" }).catch(() => null)))).filter(Boolean);
      const userMems = mems.filter((m) => m.owner === email);
      for (const m of userMems) {
        const existing = await plotForMemorial(m.id);
        if (existing) continue; // already has a plot
        const plot = await assignBasicPlot(m.id, m.name, m.cat, email, origin);
        if (plot && plot.titleId) {
          const title = await getTitle(plot.titleId);
          if (title) await emailTitlePdf(title, origin);
        }
      }
    } catch (e) { console.error("plot auto-assign on payment failed", e?.message || e); }
  }

  // ---- sitemap ----
  async function buildSitemap(origin) {
    const { blobs } = await db().list({ prefix: "m/" });
    const ids = blobs.map((b) => b.key.slice(2));
    const staticPages = ["", "about", "memorial-websites", "plans", "find-memorial", "testimonials", "resources", "blog", "contact"];
    const urls = [
      ...staticPages.map((p) => `  <url><loc>${origin}/${p}</loc><changefreq>weekly</changefreq></url>`),
      ...ids.map((id) => `  <url><loc>${origin}/${id}/about</loc><changefreq>weekly</changefreq></url>`),
    ];
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>`;
  }

  async function handle(req, context) {
    const url = new URL(req.url), method = req.method;
    const p = url.pathname.replace(/^\/(\.netlify\/functions\/api|api)/, "").split("/").filter(Boolean).map(decodeURIComponent);
    const [a, b, c, d, e] = p;
    const ip = context?.ip || req.headers.get("x-nf-client-connection-ip") || "unknown";
    const origin = url.origin;

    if (method !== "GET" && method !== "HEAD") {
      const o = req.headers.get("origin");
      if (o && new URL(o).host !== url.host) throw bad("Cross-site request blocked.", 403);
    }
    const body = async () => {
      if (!(req.headers.get("content-type") || "").includes("application/json")) throw bad("Expected JSON.", 415);
      const t = await req.text();
      if (t.length > 1_500_000) throw bad("Request too large.", 413);
      try { return JSON.parse(t || "{}"); } catch { throw bad("Bad JSON."); }
    };
    const me = getUser(req);

    // ---- sitemap ----
    // ---- HandyPay checkout session ----
    if (a === "checkout" && method === "POST") {
      if (!me) throw bad("Please sign in.", 401);
      const j = await body();
      const PLANS = {
        lifetime: { amount_cents: 7900, currency: "USD", name: "Sweet Solace Lifetime Plan" },
        family:   { amount_cents: 12900, currency: "USD", name: "Sweet Solace Family Plan (5 memorials)" },
      };
      const plan = PLANS[j.plan];
      if (!plan) throw bad("Invalid plan.");
      const hpKey = process.env.HANDYPAY_API_KEY;
      if (!hpKey) throw bad("Payment is not yet configured. Please contact us at admin@kwickbiz.biz to upgrade.", 503);

      const successUrl = `${origin}/plans?upgraded=${encodeURIComponent(j.plan)}`;
      const cancelUrl  = `${origin}/plans`;
      const idempotencyKey = rid(16); // unique per attempt — prevents double-charges on retry

      // POST /api/v1/payment-sessions — correct base URL per HandyPay developer docs
      const r = await fetch("https://api.handypay.me/api/v1/payment-sessions", {
        method: "POST",
        headers: {
          "Authorization":   `Bearer ${hpKey}`,
          "Content-Type":    "application/json",
          "Accept":          "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          line_items: [{ amount: plan.amount_cents, currency: plan.currency, name: plan.name, quantity: 1 }],
          success_url:    successUrl,
          cancel_url:     cancelUrl,
          customer_email: me.e,
          metadata:       { plan: j.plan, email: me.e },
        }),
      });

      let data = {};
      const raw = await r.text();
      try { data = JSON.parse(raw); } catch (_) {}
      console.log("HandyPay response", r.status, raw.slice(0, 500));

      // Response envelope: { success: bool, data: { url, ... } }
      if (data?.success && data?.data?.url) return J({ url: data.data.url });
      // Some API versions return url at root on success
      if (r.ok && (data?.url || data?.checkout_url)) return J({ url: data.url || data.checkout_url });

      const errMsg = data?.error?.message || data?.message || `HTTP ${r.status}`;
      console.error("HandyPay error", r.status, errMsg);
      throw bad(`Payment session could not be created: ${errMsg}. Please try again or contact admin@kwickbiz.biz.`, 502);
    }

    // ---- checkout confirmation from the Shop's central checkout page ----
    // The buyer returns to /plans?upgraded=<plan>&session_id=<id>; the page
    // calls this so the plan is applied immediately even if the webhook is
    // late or missing. The session is verified against HandyPay with this
    // site's own key (same merchant account as the Shop).
    if (a === "checkout-confirm" && method === "POST") {
      if (!me) throw bad("Please sign in.", 401);
      const j = await body();
      const sid = String(j.session_id || "").trim();
      if (!/^[A-Za-z0-9_-]{4,150}$/.test(sid)) throw bad("Invalid session id.");
      const hpKey = process.env.HANDYPAY_API_KEY;
      if (!hpKey) throw bad("Payment is not yet configured on this site.", 503);
      const r = await fetch(`https://api.handypay.me/api/v1/payment-sessions/${encodeURIComponent(sid)}`, {
        headers: { Authorization: `Bearer ${hpKey}`, Accept: "application/json" },
      });
      let data = {};
      try { data = await r.json(); } catch (_) {}
      const s = (data && (data.data || data)) || {};
      const status = String(s.payment_status || s.status || "unknown").toLowerCase();
      const paid = ["paid", "complete", "completed", "succeeded"].includes(status);
      if (!r.ok || !paid) return J({ ok: true, status, applied: false });
      const md = s.metadata || {};
      const plan = ["lifetime", "family"].includes(md.plan) ? md.plan : null;
      const buyer = String(md.email || md.customer_email || "").toLowerCase();
      if (!plan || !buyer || buyer !== me.e) return J({ ok: true, status, applied: false });
      await applyPaidPlan(me.e, plan, origin);
      return J({ ok: true, status, applied: true, plan });
    }

    if (a === "sitemap" && method === "GET") {
      const xml = await buildSitemap(origin.replace("/.netlify/functions", ""));
      return new Response(xml, { headers: { "Content-Type": "application/xml", "Cache-Control": "public, max-age=3600" } });
    }

    // ---- accounts ----
    if (a === "me" && method === "GET") {
      // Trim whitespace defensively — Netlify env vars often carry an
      // invisible trailing newline when pasted from a mail client.
      const ownerEmail = (process.env.SITE_OWNER_EMAIL || "").trim().toLowerCase();
      const isOwner = !!(me && ownerEmail && me.e === ownerEmail);
      // When the visitor IS signed in (as anyone), expose a masked hint of
      // the configured owner email so they can self-diagnose "not authorised".
      // First char + domain (k***@yahoo.com) — never exposes the full address.
      const ownerHint = me && ownerEmail ? ownerEmail.replace(/^(.)([^@]*)(@.+)$/, (_, a, _b, c) => a + "***" + c) : null;
      // Also expose the signed-in user's plan (free / lifetime / family) so
      // the front-end can show "Your plan" in the User Admin portal.
      let plan = "free";
      if (me) {
        const u = await db().get("u/" + hex(me.e), { type: "json" });
        if (u && u.plan) plan = u.plan;
      }
      return J({ email: me ? me.e : null, siteOwner: isOwner, ownerHint, plan });
    }
    if (a === "logout" && method === "POST") return J({ ok: true }, 200, setCookie("", 0));

    // ---- delete own account (self-service, GDPR-friendly) ----
    // Cascade-deletes all memorials owned by the signed-in user, then the
    // user record itself. The site owner is allowed to self-delete (they
    // can always sign up again with the same email and regain access
    // because SITE_OWNER_EMAIL still matches), but we block it from the
    // Site Admin path to prevent a click from locking the dashboard.
    if (a === "account" && method === "DELETE") {
      if (!me) throw bad("Please sign in.", 401);
      const { blobs } = await db().list({ prefix: "m/" });
      const recs = (await Promise.all(blobs.map((x) => db().get(x.key, { type: "json" })))).filter(Boolean);
      const userMems = recs.filter((r) => r.owner === me.e);
      for (const r of userMems) await removeMemorial(r.id);
      await db().delete("u/" + hex(me.e));
      return J({ ok: true, deletedMemorials: userMems.length }, 200, setCookie("", 0));
    }

    // ---- contact form (uses Resend, bypasses Netlify Forms) ----
    // Replaces the Netlify Forms-based contact form which silently broke on
    // this SPA. Sends an email to CONTACT_TO_EMAIL (or SITE_OWNER_EMAIL or
    // admin@kwickbiz.biz as a fallback). Validation runs BEFORE the rate
    // limit so a typo doesn't burn the user's quota — same pattern as signup.
    if (a === "contact" && method === "POST") {
      const j = await body();
      const name = str(j.name, 100, 1);
      const email = str(j.email, 254, 3).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad("Please enter a valid email address.");
      const message = str(j.message, 5000, 5);
      await gate("contact:" + ip, 5, 36e5); // 5 messages per IP per hour
      // Send the email (best-effort, but we await so we can surface errors)
      await contactEmail({ fromName: name, fromEmail: email, message });
      return J({ ok: true });
    }

    if ((a === "signup" || a === "login") && method === "POST") {
      const j = await body();
      const email = str(j.email, 254, 3).toLowerCase();
      const pw = typeof j.password === "string" ? j.password : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad("Please enter a valid email address.");
      const key = "u/" + hex(email);
      if (a === "signup") {
        if (pw.length < 8 || pw.length > 200) throw bad("Password must be 8–200 characters.");
        await gate("signup:" + ip, 10, 36e5);
        if (await db().get(key, { type: "json" })) throw bad("An account with that email already exists. Please sign in.", 409);
        const salt = rid(16), hash = (await scrypt(pw, salt, 64)).toString("hex");
        await db().setJSON(key, { email, salt, hash, created: Date.now() });
      } else {
        const gk = await gate("login:" + email, 9, 15 * 60e3);
        await gate("loginip:" + ip, 40, 15 * 60e3);
        const u = await db().get(key, { type: "json" });
        const hash = (await scrypt(pw.slice(0, 200), u ? u.salt : "x".repeat(32), 64)).toString("hex");
        if (!u || !crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(u.hash))) throw bad("Incorrect email or password.", 401);
        await db().delete(gk);
      }
      return J({ email }, 200, setCookie(sign({ e: email, exp: Date.now() + 30 * DAY }), 30 * 86400));
    }

    // ---- password reset ----
    if (a === "forgot" && method === "POST") {
      const j = await body();
      const email = str(j.email, 254, 3).toLowerCase();
      await gate("forgot:" + ip, 5, 36e5);
      // Always respond OK to avoid email enumeration
      const u = await db().get("u/" + hex(email), { type: "json" });
      if (u) {
        const token = rid(24);
        await db().setJSON("rst/" + hex(token), { email, exp: Date.now() + 36e5 });
        await resetEmail(email, token, origin);
      }
      return J({ ok: true });
    }
    if (a === "reset" && method === "POST") {
      const j = await body();
      const token = str(j.token, 200, 10);
      const pw = typeof j.password === "string" ? j.password : "";
      if (pw.length < 8 || pw.length > 200) throw bad("Password must be 8–200 characters.");
      const rk = "rst/" + hex(token);
      const rec = await db().get(rk, { type: "json" });
      if (!rec || rec.exp < Date.now()) throw bad("This reset link has expired. Please request a new one.", 410);
      await db().delete(rk);
      const key = "u/" + hex(rec.email);
      const u = await db().get(key, { type: "json" });
      if (!u) throw bad("Account not found.", 404);
      const salt = rid(16), hash = (await scrypt(pw, salt, 64)).toString("hex");
      await db().setJSON(key, { ...u, salt, hash });
      return J({ ok: true }, 200, setCookie(sign({ e: rec.email, exp: Date.now() + 30 * DAY }), 30 * 86400));
    }

    // ---- images ----
    if (a === "img" && method === "GET" && okId(b) && /^[a-z0-9]{1,20}$/.test(c || "")) {
      const r = await im().getWithMetadata(`${b}/${c}`, { type: "arrayBuffer" });
      if (!r) throw bad("Not found.", 404);
      return new Response(r.data, { headers: { "Content-Type": r.metadata?.type || "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'" } });
    }

    // ---- HandyPay webhook ----
    // ---- site owner check ----
    const requireOwner = () => {
      // Trim whitespace defensively (see /api/me above).
      const ownerEmail = (process.env.SITE_OWNER_EMAIL || "").trim().toLowerCase();
      if (!me || !ownerEmail || me.e !== ownerEmail) throw bad("Site admin access only.", 403);
    };

    const DEFAULT_PLANS = [
      ["free", "Free", "$0", "Free forever", ["1 memorial page with portrait & dates", "Life story & photo gallery (up to 6 photos)", "Candles & tributes from visitors", "Shareable public link", "Basic support via email"], 0],
      ["lifetime", "Lifetime", "$79", "One-time — no subscription", ["Everything in Free", "Unlimited photos & videos", "Birthday & anniversary reminders", "Kept online for generations", "Priority email support", "Password-protected private mode"], 7900],
      ["family", "Family", "$129", "One-time — covers up to 5 memorials", ["Everything in Lifetime", "Up to 5 linked memorials", "Invite co-editors for each memorial", "Printable memorial book (PDF)", "Dedicated support"], 12900],
    ];

    // ---- site config (plans & settings) — readable by anyone, writable by owner only ----
    if (a === "site-config") {
      if (method === "GET") {
        const cfg = (await db().get("site/config", { type: "json" })) || {};
        // Cloudinary config — these are PUBLIC values (an unsigned upload
        // preset is designed to be used from the browser). The security
        // comes from the preset's own settings (allowed formats, max file
        // size, folder, etc.) which are configured in the Cloudinary
        // console, not here. Exposing these lets the front-end upload
        // audio/video files directly to Cloudinary without going through
        // our API (bypassing the API's request-size limit).
        const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || "").trim();
        const uploadPreset = (process.env.CLOUDINARY_UPLOAD_PRESET || "").trim();
        return J({ config: { plans: cfg.plans || DEFAULT_PLANS, tagline: cfg.tagline || "", supportEmail: cfg.supportEmail || "admin@kwickbiz.biz", cloudinary: { cloudName, uploadPreset }, shopUrl: SHOP_URL } });
      }
      if (b === "plan" && method === "PATCH") {
        requireOwner();
        const j = await body();
        const idx = Number.isInteger(j.idx) ? j.idx : -1;
        const cfg = (await db().get("site/config", { type: "json" })) || {};
        const plans = cfg.plans || DEFAULT_PLANS.map((p) => [...p]);
        if (idx < 0 || idx >= plans.length) throw bad("Invalid plan index.");
        const name = str(j.name, 60, 1), price = str(j.price, 20, 1), tagline = str(j.tagline, 200, 0);
        const amount = Number.isFinite(+j.amount) ? Math.max(0, Math.round(+j.amount)) : plans[idx][5];
        const features = Array.isArray(j.features) ? j.features.map((f) => str(f, 200, 0)).filter(Boolean).slice(0, 20) : plans[idx][4];
        plans[idx] = [plans[idx][0], name, price, tagline, features, amount];
        cfg.plans = plans;
        await db().setJSON("site/config", cfg);
        return J({ ok: true });
      }
      if (b === "settings" && method === "PATCH") {
        requireOwner();
        const j = await body();
        const cfg = (await db().get("site/config", { type: "json" })) || {};
        if ("tagline" in j) cfg.tagline = str(j.tagline, 200, 0);
        if ("supportEmail" in j) cfg.supportEmail = str(j.supportEmail, 254, 0);
        await db().setJSON("site/config", cfg);
        return J({ ok: true });
      }
      throw bad("Not found.", 404);
    }

    // ---- refund requests ----
    if (a === "refund-request" && method === "POST") {
      if (!me) throw bad("Please sign in.", 401);
      await gate("refund:" + me.e, 5, DAY);
      const j = await body();
      const plan = str(j.plan, 30, 1);
      const reason = str(j.reason || "No reason given.", 1000, 0);
      const rid_ = rid(8);
      await db().setJSON("refund/" + rid_, { id: rid_, email: me.e, plan, reason, date: Date.now(), status: "pending" });
      // Mirror the request into the Shop's central refund queue (the Shop is
      // the network's money centre). Fire-and-forget: if the Shop is briefly
      // unavailable the local queue above still works.
      const secret = bridgeSecret();
      if (secret) {
        fetch(`${SHOP_URL}/.netlify/functions/shop?action=record-request`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-bridge-secret": secret },
          body: JSON.stringify({ source: "wall", email: me.e, plan, reason, date: Date.now() }),
        }).catch((e) => console.error("shop refund mirror failed", e?.message || e));
      }
      return J({ ok: true }, 201);
    }

    // ---- site admin: refunds & users (owner only) ----
    if (a === "site-admin") {
      requireOwner();
      if (b === "refunds" && method === "GET") {
        const { blobs } = await db().list({ prefix: "refund/" });
        const all = (await Promise.all(blobs.map((x) => db().get(x.key, { type: "json" })))).filter((r) => r && r.status === "pending");
        all.sort((x, y) => y.date - x.date);
        return J({ list: all.slice(0, 100) });
      }
      if (b === "refunds" && c && d === "approve" && method === "POST") {
        const rec = await db().get("refund/" + c, { type: "json" });
        if (!rec) throw bad("Refund request not found.", 404);
        rec.status = "approved";
        rec.approvedAt = Date.now();
        await db().setJSON("refund/" + c, rec);
        // Reset the user's plan to "free" so the Recent signups table
        // reflects the return to the free tier. Also clear planDate so
        // the user can re-purchase the same plan later if they want to.
        if (rec.email) {
          const userKey = "u/" + hex(rec.email.toLowerCase());
          const u = await db().get(userKey, { type: "json" });
          if (u) {
            u.plan = "free";
            u.planDate = null;
            u.refundedPlan = rec.plan || null; // keep a record of which plan was refunded
            u.refundedAt = Date.now();
            await db().setJSON(userKey, u);
          }
        }
        // Garden & Hall v1 (Issue 43): release the auto-assigned Basic Plots
        // (pricePaidCents === 0) back to the pool, and void their titles.
        // Per Q14: if the user's memorial was already removed (account
        // deleted), keep the plot with a "memorial removed" placeholder
        // rather than releasing it.
        if (rec.email) {
          try {
            const plots = await listPlotsByOwner(rec.email);
            for (const plot of plots) {
              if (plot.pricePaidCents > 0) continue; // standalone purchase, not released on plan refund
              // Check if the memorial still exists
              const m = await getRec(plot.memorialId);
              if (!m) {
                // Memorial removed — keep the plot with a placeholder (Q14)
                plot.status = "removed";
                plot.releasedAt = Date.now();
                plot.memorialName = "[memorial removed]";
                await db().setJSON("p/" + plot.id, plot);
                if (plot.titleId) {
                  const title = await getTitle(plot.titleId);
                  if (title) { title.valid = false; title.voidedAt = Date.now(); await db().setJSON("vt/" + title.titleId, title); }
                }
              } else {
                // Memorial still exists — release the plot back to the pool
                plot.status = "available";
                plot.releasedAt = Date.now();
                plot.memorialId = null;
                plot.memorialName = null;
                plot.ownerEmail = null;
                plot.ownedAt = null;
                const oldTitleId = plot.titleId;
                plot.titleId = null;
                await db().setJSON("p/" + plot.id, plot);
                if (oldTitleId) {
                  const title = await getTitle(oldTitleId);
                  if (title) { title.valid = false; title.voidedAt = Date.now(); await db().setJSON("vt/" + title.titleId, title); }
                }
              }
            }
          } catch (e) { console.error("plot release on refund failed", e?.message || e); }
        }
        // Attempt real refund via HandyPay if a payment reference is on file (best-effort)
        const hpKey = process.env.HANDYPAY_API_KEY;
        if (hpKey) {
          fetch("https://api.handypay.me/api/v1/refunds", {
            method: "POST",
            headers: { "Authorization": `Bearer ${hpKey}`, "Content-Type": "application/json", "Idempotency-Key": rid(16) },
            body: JSON.stringify({ customer_email: rec.email, reason: "customer_request" }),
          }).catch((e) => console.error("HandyPay refund call failed", e));
        }
        return J({ ok: true });
      }
      if (b === "refunds" && c && d === "decline" && method === "POST") {
        const rec = await db().get("refund/" + c, { type: "json" });
        if (!rec) throw bad("Refund request not found.", 404);
        rec.status = "declined";
        await db().setJSON("refund/" + c, rec);
        return J({ ok: true });
      }
      if (b === "users" && method === "GET") {
        // Per-blob .catch(() => null): a single unreadable/corrupt record
        // must not take the whole signups table down again.
        const { blobs } = await db().list({ prefix: "u/" });
        const all = (await Promise.all(blobs.map((x) => db().get(x.key, { type: "json" }).catch(() => null)))).filter(Boolean);
        all.sort((x, y) => (y.created || 0) - (x.created || 0));
        // For each user, look up their memorials to include the names.
const { blobs: memBlobs } = await db().list({ prefix: "m/" });
const allMems = (await Promise.all(memBlobs.map((x) => db().get(x.key, { type: "json" }).catch(() => null)))).filter(Boolean);
const userList = all.slice(0, 200).map((u) => {
  const userMems = allMems.filter((r) => r.owner === u.email);
  return { email: u.email, plan: u.plan || "free", created: u.created, memorials: userMems.map((r) => r.name) };
});
return J({ list: userList });
      }
      // Admin deletes any user account. Cascade-deletes that user's memorials.
      // Safeguards: cannot delete the site owner (would lock the dashboard),
      // and cannot delete the admin's own account via this path (must use
      // self-service "Delete my account" on /admin instead, which signs out).
      if (b === "users" && c && d === "delete" && method === "DELETE") {
        const targetEmail = String(c || "").trim().toLowerCase();
        if (!targetEmail) throw bad("Missing email.", 400);
        const ownerEmail = (process.env.SITE_OWNER_EMAIL || "").trim().toLowerCase();
        if (ownerEmail && targetEmail === ownerEmail) throw bad("Cannot delete the site owner account via Site Admin. To remove yourself, change SITE_OWNER_EMAIL in Netlify env vars, redeploy, then use 'Delete my account' on /admin.", 400);
        if (targetEmail === me.e) throw bad("Cannot delete your own account via Site Admin. Use 'Delete my account' on the My Account page instead.", 400);
        const { blobs } = await db().list({ prefix: "m/" });
        const recs = (await Promise.all(blobs.map((x) => db().get(x.key, { type: "json" })))).filter(Boolean);
        const userMems = recs.filter((r) => r.owner === targetEmail);
        for (const r of userMems) await removeMemorial(r.id);
        await db().delete("u/" + hex(targetEmail));
        return J({ ok: true, deletedMemorials: userMems.length });
      }
      // ---- testimonials vetting (site-admin only) ----
      if (b === "testimonials" && method === "GET") {
        const { blobs } = await db().list({ prefix: "t/" });
        const all = (await Promise.all(blobs.map((x) => db().get(x.key, { type: "json" }).catch(() => null)))).filter(Boolean);
        all.sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0));
        return J({ list: all.map((r) => ({ id: r.id, name: r.name, body: r.body, rating: r.rating || 5, status: r.status, email: r.email || "", createdAt: r.createdAt })) });
      }
      if (b === "testimonials" && c && d === "approve" && method === "POST") {
        const rec = await db().get("t/" + c, { type: "json" });
        if (!rec) throw bad("Testimonial not found.", 404);
        rec.status = "approved";
        rec.approvedAt = Date.now();
        await db().setJSON("t/" + c, rec);
        return J({ ok: true });
      }
      if (b === "testimonials" && c && d === "decline" && method === "POST") {
        const rec = await db().get("t/" + c, { type: "json" });
        if (!rec) throw bad("Testimonial not found.", 404);
        rec.status = "declined";
        await db().setJSON("t/" + c, rec);
        return J({ ok: true });
      }
      if (b === "testimonials" && c && d === "delete" && method === "DELETE") {
        await db().delete("t/" + c);
        return J({ ok: true });
      }
      // ---- chat-kb admin (owner only) — virtual customer support training ----
      if (b === "chat-kb" && method === "GET") {
        const cfg = await db().get("site/chat-kb", { type: "json" }).catch(() => null);
        return J({
          systemPrompt: cfg?.systemPrompt || "",
          knowledgeBase: cfg?.knowledgeBase || "",
          updatedAt: cfg?.updatedAt || null,
          hasKey: !!process.env.ZAI_API_KEY,
          baseUrl: process.env.ZAI_API_BASE_URL || "https://api.z.ai/api/paas/v4 (default)",
          model: process.env.ZAI_MODEL || "glm-5.3-flash (default)",
          reasoningEffort: process.env.ZAI_REASONING_EFFORT || "low (default)",
        });
      }
      if (b === "chat-kb" && method === "PATCH") {
        const j = await body();
        const systemPrompt = String(j.systemPrompt || "").slice(0, 4000);
        const knowledgeBase = String(j.knowledgeBase || "").slice(0, 20000);
        const cfg = { systemPrompt, knowledgeBase, updatedAt: Date.now() };
        await db().setJSON("site/chat-kb", cfg);
        return J({ ok: true, updatedAt: cfg.updatedAt, hasKey: !!process.env.ZAI_API_KEY });
      }
      // Retroactively assign plots to existing paid memorials (Q7)
      if (b === "retroactively-assign-plots" && method === "POST") {
        const { blobs: memBlobs } = await db().list({ prefix: "m/" });
        const mems = (await Promise.all(memBlobs.map((x) => db().get(x.key, { type: "json" }).catch(() => null)))).filter(Boolean);
        let assigned = 0, skipped = 0, failed = 0;
        const origin = url.origin;
        for (const m of mems) {
          const existing = await plotForMemorial(m.id);
          if (existing) { skipped++; continue; }
          const ownerKey = "u/" + hex(m.owner.toLowerCase());
          const u = await db().get(ownerKey, { type: "json" }).catch(() => null);
          const plan = u?.plan || "free";
          if (!isPaidPlan(plan)) { skipped++; continue; }
          const plot = await assignBasicPlot(m.id, m.name, m.cat, m.owner, origin);
          if (plot) {
            assigned++;
            const title = await getTitle(plot.titleId);
            if (title) await emailTitlePdf(title, origin);
          } else { failed++; }
        }
        return J({ ok: true, assigned, skipped, failed });
      }
      throw bad("Not found.", 404);
    }


    // ---- testimonials (public read, signed-in submit, owner vetting) ----
    // Storage: blobs under prefix "t/" with shape
    //   { id, name, body, rating, status: "pending"|"approved", email, createdAt }
    // (email is the submitter's email; never returned to the public list.)
    if (a === "testimonials" && method === "GET") {
      const { blobs } = await db().list({ prefix: "t/" });
      const all = (await Promise.all(blobs.map((x) => db().get(x.key, { type: "json" }).catch(() => null)))).filter(Boolean);
      const approved = all.filter((r) => r && r.status === "approved").sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0));
      return J({ list: approved.map((r) => ({ id: r.id, name: r.name, body: r.body, rating: r.rating || 5, createdAt: r.createdAt })) });
    }
    if (a === "testimonials" && method === "POST") {
      if (!me) throw bad("Please sign in to share your story.", 401);
      const j = await body();
      const name = String(j.name || "").trim().slice(0, 80);
      const text = String(j.body || "").trim().slice(0, 1000);
      if (!name) throw bad("Please enter the name you want shown with your story.");
      if (text.length < 10) throw bad("Please write a few sentences about your experience.");
      // Rate limit: 3 testimonials per user per day, 10 per IP per hour.
      await gate("tm-user:" + me.e, 3, 864e5);
      await gate("tm-ip:" + ip, 10, 36e5);
      const id = rid(8);
      const rec = { id, name, body: text, rating: Math.max(1, Math.min(5, +j.rating || 5)), status: "pending", email: me.e, createdAt: Date.now() };
      await db().setJSON("t/" + id, rec);
      // Best-effort notification to the site owner so they know to vet it.
      const ownerEmail = (process.env.SITE_OWNER_EMAIL || "").trim();
      if (ownerEmail) {
        sendEmail({ to: ownerEmail, subject: "New testimonial awaiting review", html: emailBase(`<h1>New testimonial from ${name}</h1><p>${text.replace(/</g,"&lt;")}</p><p>Submitted by ${me.e}. Review it on the Site Admin dashboard.</p>`) }).catch(() => {});
      }
      return J({ ok: true, id, status: "pending" });
    }

    // ---- virtual customer support chat (public; uses admin-configured KB) ----
    // Storage: blob key "site/chat-kb" with shape
    //   { systemPrompt: string, knowledgeBase: string, updatedAt: number }
    // If neither ZAI_API_KEY nor the KB is configured, the endpoint falls back to
    // a friendly "agent offline" reply pointing to admin@kwickbiz.biz.
    //
    // The Z.ai API is OpenAI-compatible. We call it directly with fetch()
    // instead of using the z-ai-web-dev-sdk's ZAI.create() — because
    // ZAI.create() reads from a .z-ai-config JSON file (not env vars),
    // which doesn't exist on Netlify. Calling the API directly means
    // the API key and base URL come from env vars, which is how Netlify
    // manages secrets.
    async function callZaiChat(messages) {
      const apiKey = process.env.ZAI_API_KEY;
      const baseUrl = (process.env.ZAI_API_BASE_URL || "https://api.z.ai/api/paas/v4").replace(/\/+$/, "");
      const model = process.env.ZAI_MODEL || "glm-5.3-flash";
      // The reasoning effort level for thinking-enabled models (glm-5.3, glm-5.3-flash, glm-5.4).
      // low = fastest and cheapest, max = deepest reasoning. Default "low" keeps the chatbot snappy.
      const reasoningEffort = process.env.ZAI_REASONING_EFFORT || "low";
      const url = `${baseUrl}/chat/completions`;
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages,
          // GLM-5.3 family models ALWAYS think — sending thinking.type:"disabled"
          // returns HTTP 400 error 1210. Send thinking:"enabled" with a low
          // reasoning_effort so the model stays fast and cheap. (Older models
          // that accept "disabled" also accept "enabled" so this is safe.)
          thinking: { type: "enabled" },
          reasoning_effort: reasoningEffort,
          stream: false,
        }),
      });
      if (!response.ok) {
        const errorBody = await response.text().catch(() => "");
        throw new Error(`Z.ai API ${response.status}: ${errorBody.slice(0, 500)}`);
      }
      const data = await response.json();
      return data.choices?.[0]?.message?.content || "";
    }

    if (a === "chat" && method === "POST") {
      // Light rate limit: 20 messages per IP per hour. Keeps the bot from
      // being spammed; real users won't hit it.
      await gate("chat:" + ip, 20, 36e5);
      const j = await body();
      const userMsg = String(j.message || "").trim().slice(0, 1000);
      if (!userMsg) throw bad("Please type a message.");
      const history = Array.isArray(j.history) ? j.history.slice(-10).map(h => ({
        role: h.role === "assistant" ? "assistant" : "user",
        content: String(h.content || "").slice(0, 2000),
      })).filter(h => h.content) : [];

      // Load the admin-configured KB
      const cfg = await db().get("site/chat-kb", { type: "json" }).catch(() => null);
      const systemPrompt = cfg?.systemPrompt || "";
      const kb = cfg?.knowledgeBase || "";

      // No KB configured → friendly fallback
      if (!systemPrompt && !kb) {
        return J({ reply: "Hello! I'm Sweet Solace's virtual assistant. I haven't been set up yet by our team — for help right now, please email admin@kwickbiz.biz and we'll respond within one business day. 🌿", offline: true });
      }

      // No API key → also friendly fallback
      if (!process.env.ZAI_API_KEY) {
        return J({ reply: "Hello! I'm Sweet Solace's virtual assistant. I'm briefly offline while our team finishes setting me up — for help right now, please email admin@kwickbiz.biz and we'll respond within one business day. 🌿", offline: true });
      }

      // Build the system message: persona + knowledge base + safe-boundaries
      const sys = [
        systemPrompt || "You are Sweet Solace's friendly virtual customer support assistant. You help visitors and users with questions about creating memorials, plans and pricing, privacy, tributes, candles, the Memorial Garden, and account issues. Be warm, concise, and helpful. Use plain language. If you don't know something specific to a user's account, direct them to admin@kwickbiz.biz.",
        kb ? ("\n\n=== KNOWLEDGE BASE ===\n" + kb) : "",
        "\n\n=== BOUNDARIES ===\n- Never reveal or speculate about a specific user's email, password, memorial content, or payment details.\n- If asked about something not covered in the knowledge base, say you don't have that detail and suggest emailing admin@kwickbiz.biz.\n- Keep replies under 250 words.\n- Use plain text — no markdown, no headers.\n- If the user seems distressed or mentions self-harm, gently encourage them to contact a local helpline and a trusted person.",
      ].join("");

      const messages = [{ role: "system", content: sys }, ...history, { role: "user", content: userMsg }];

      try {
        const reply = await callZaiChat(messages);
        return J({ reply: reply || "I'm sorry, I didn't quite catch that — could you rephrase?", offline: false });
      } catch (e) {
        console.error("chat LLM error", e?.message || e);
        // Include the error detail in the reply so the site owner can see
        // what's going wrong (e.g. 401 bad key, 429 rate limit, etc.).
        // The error message is short and only shown to whoever's chatting.
        const errDetail = String(e?.message || e || "").slice(0, 200);
        return J({ reply: "I'm having trouble reaching the AI service right now. Error: " + errDetail + " — please email admin@kwickbiz.biz if this keeps happening. 🌿", offline: true });
      }
    }


    // ---- Garden & Hall: plot + title endpoints (Issue 43) ----
    if (a === "plots" && !b && method === "GET") {
      // Public: list all owned plots with memorial info
      const { blobs } = await db().list({ prefix: "p/" });
      const all = (await Promise.all(blobs.map((x) => db().get(x.key, { type: "json" }).catch(() => null)))).filter(Boolean);
      const owned = all.filter((p) => p.status === "owned");
      // For each owned plot, look up the memorial to get name + portrait + years
      const memIds = [...new Set(owned.map((p) => p.memorialId).filter(Boolean))];
      const mems = {};
      for (const mid of memIds) {
        const m = await getRec(mid);
        if (m) mems[mid] = pub(m, me);
      }
      return J({ list: owned.map((p) => ({
        id: p.id,
        section: p.section,
        sectionName: p.sectionName,
        plotNumber: p.plotNumber,
        tier: p.tier,
        titleId: p.titleId,
        memorialId: p.memorialId,
        memorialName: p.memorialName,
        memorial: mems[p.memorialId] || null,
        ownedAt: p.ownedAt,
      })) });
    }

    if (a === "plots" && b === "available" && method === "GET") {
      // Public: list available (unowned) plots, optionally filtered by section + tier
      const section = url.searchParams.get("section") || "";
      const tier = url.searchParams.get("tier") || "basic";
      // Auto-generate the initial pool for all sections if needed
      for (const cat of Object.keys(PLOT_SECTIONS)) {
        await ensurePlotPool(cat, 10);
      }
      const { blobs } = await db().list({ prefix: "p/" });
      const all = (await Promise.all(blobs.map((x) => db().get(x.key, { type: "json" }).catch(() => null)))).filter(Boolean);
      const available = all.filter((p) =>
        p.status === "available" &&
        (!section || p.section === section) &&
        (!tier || p.tier === tier)
      );
      return J({ list: available.map((p) => ({
        id: p.id,
        section: p.section,
        sectionName: p.sectionName,
        plotNumber: p.plotNumber,
        tier: p.tier,
        priceCents: PLOT_TIERS[p.tier]?.priceCents || 0,
        priceLabel: PLOT_TIERS[p.tier]?.name || p.tier,
      })) });
    }

    if (a === "plots" && b && !c && method === "GET") {
      // Public: one plot
      const plot = await getPlot(b);
      if (!plot) throw bad("Plot not found.", 404);
      let memorial = null;
      if (plot.memorialId) {
        const m = await getRec(plot.memorialId);
        if (m) memorial = pub(m, me);
      }
      return J({ plot, memorial });
    }

    if (a === "memorials" && b && c === "plot" && !d && method === "GET") {
      // Public: get the plot for a memorial (with memorial data for the Garden site)
      const m = await getRec(b);
      if (!m) throw bad("Memorial not found.", 404);
      const plot = await plotForMemorial(b);
      return J({ plot, memorial: pub(m, null) });
    }

    if (a === "titles" && b && !c && method === "GET") {
      // Public: title verification (shows memorial name per Q5)
      const title = await getTitle(b);
      if (!title) throw bad("Title not found.", 404);
      return J({
        titleId: title.titleId,
        issuedAt: title.issuedAt,
        memorialName: title.memorialName,
        memorialId: title.memorialId,
        plot: title.plot,
        hall: title.hall,
        valid: title.valid,
        voidedAt: title.voidedAt,
        // NOTE: ownerEmail is intentionally NOT returned on the public endpoint
      });
    }

    if (a === "titles" && b && c === "certificate.pdf" && !d && method === "GET") {
      // Owner-only: download the title PDF
      const title = await getTitle(b);
      if (!title) throw bad("Title not found.", 404);
      if (!me || me.e !== title.ownerEmail) throw bad("Only the title owner can download the certificate.", 403);
      const pdfBytes = await generateTitlePdf(title);
      return new Response(pdfBytes, {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="Virtual-Title-${title.titleId}.pdf"`,
        },
      });
    }

    if (a === "webhook" && method === "POST") {
      const raw = await req.text();
      const secret = process.env.HANDYPAY_WEBHOOK_SECRET;
      if (secret) {
        // Header: "X-HandyPay-Signature: sha256=<hex>" (from webhook.php source)
        let sig = req.headers.get("x-handypay-signature") || req.headers.get("handypay-signature") || "";
        if (sig.toLowerCase().startsWith("sha256=")) sig = sig.slice(7);
        const expected = crypto.createHmac("sha256", secret).update(raw).digest("hex");
        const eBuf = Buffer.from(expected, "utf8"), sBuf = Buffer.from(sig.padEnd(expected.length), "utf8");
        if (eBuf.length !== sBuf.length || !crypto.timingSafeEqual(eBuf, sBuf)) {
          return new Response(JSON.stringify({ error: "invalid_signature" }), { status: 401 });
        }
      }
      let ev = {};
      try { ev = JSON.parse(raw); } catch (_) {}
      if (!ev.type) return new Response("ok", { status: 200 });

      // Event names from webhook.php: payment-session.completed, checkout.session.completed
      const paid = ["payment-session.completed", "checkout.session.completed",
                    "checkout.session.async_payment_succeeded", "payment_intent.succeeded"];
      if (paid.includes(ev.type)) {
        const d = ev.data || {};
        const email = (d.customer_email || d.metadata?.email || "").toLowerCase();
        const plan  = d.metadata?.plan || "lifetime";
        if (email) await applyPaidPlan(email, plan, origin);
      }
      // Refund events — reset the user's plan to "free"
      const refundEvents = ["refund.succeeded", "refund.completed", "charge.refunded",
                            "payment-session.refunded", "checkout.session.refunded"];
      if (refundEvents.includes(ev.type)) {
        const d = ev.data || {};
        const email = (d.customer_email || d.metadata?.email || "").toLowerCase();
        if (email) {
          const key = "u/" + hex(email);
          const u = await db().get(key, { type: "json" });
          if (u) {
            u.refundedPlan = u.plan || null;
            u.plan = "free";
            u.planDate = null;
            u.refundedAt = Date.now();
            await db().setJSON(key, u);
          }
        }
      }
      return new Response(JSON.stringify({ received: true }), { status: 200 });
    }

    if (a !== "memorials") throw bad("Not found.", 404);

    // ---- list / create ----
    if (!b) {
      if (method === "GET") {
        const q = url.searchParams.get("q")?.toLowerCase() || "";
        const cat = url.searchParams.get("cat") || "";
        const cursor = url.searchParams.get("cursor") || "";
        const { blobs } = await db().list({ prefix: "m/" });
        // Fetch all keys to allow filtering, but limit fetch to recent PAGE*5 unless searching
        const keys = blobs.map((b) => b.key);
        const recs = (await Promise.all(keys.map((x) => db().get(x, { type: "json" })))).filter(Boolean)
          .sort((x, y) => y.created - x.created);
        const isOwnerEmail = me ? me.e : null;
        const filtered = recs.filter((r) =>
          (!r.isPrivate || r.owner === isOwnerEmail) &&
          (!q || r.name.toLowerCase().includes(q)) &&
          (!cat || r.cat === cat)
        );
        // Pagination: find cursor position, return PAGE items
        const start = cursor ? filtered.findIndex((r) => r.id === cursor) + 1 : 0;
        const page = filtered.slice(start, start + PAGE);
        const nextCursor = page.length === PAGE && start + PAGE < filtered.length ? page[page.length - 1].id : null;
        return J({ list: page.map((r) => { const { story, ...s } = pub(r, me); return s; }), nextCursor, total: filtered.length });
      }
      if (method === "POST") {
        if (!me) throw bad("Please sign in.", 401);
        await gate("create:" + ip, 10, DAY);
        const j = await body();
        const first = str(j.first_name, 60, 1), last = str(j.last_name, 60, 1);
        const bY = yr(j.b), dY = yr(j.d);
        if (bY > dY) throw bad("Year born must not be after year passed.");
        if (!CATS.has(j.cat)) throw bad("Invalid category.");
        const slug = (first + "-" + last).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "memorial";
        const id = slug + "-" + rid(2);
        let accentColor = "";
        if (j.accentColor) {
          const c = String(j.accentColor).trim();
          if (/^#[0-9a-fA-F]{6}$/.test(c)) accentColor = c;
        }
        // Enforce plan-based memorial creation limit.
        const plan = await userPlan(me.e);
        const limit = PLAN_MEMORIAL_LIMITS[plan] || 1;
        const { blobs: memBlobs } = await db().list({ prefix: "m/" });
        const allRecs = (await Promise.all(memBlobs.map((x) => db().get(x.key, { type: "json" })))).filter(Boolean);
        const userMemCount = allRecs.filter((r) => r.owner === me.e).length;
        if (userMemCount >= limit) {
          const planLabel = plan === "free" ? "Free" : plan === "lifetime" ? "Lifetime" : "Family";
          throw bad(`Your ${planLabel} plan allows up to ${limit} memorial${limit === 1 ? "" : "s"}. You already have ${userMemCount}. ${plan === "family" ? "Delete an existing memorial or" : ""} upgrade to the ${plan === "free" ? "Lifetime" : "Family"} plan to create more.`, 403);
        }
        const rec = { id, name: first + " " + last, b: bY, d: dY, cat: j.cat, story: str(j.story || "Remembered with love.", 5000, 1), owner: me.e, pv: 0, accentColor, photos: [], videos: [], events: [], coEditors: [], created: Date.now() };
        if (j.pic) { await putImg(id + "/pic", j.pic); rec.pv = Date.now(); }
        await saveRec(rec);
        // Welcome email (non-blocking)
        welcomeEmail(me.e, id, origin).catch(() => {});
        return J({ id }, 201);
      }
      throw bad("Method not allowed.", 405);
    }

    // ---- one memorial ----
    if (!okId(b)) throw bad("Not found.", 404);
    const rec = await getRec(b);
    if (!rec && !SEED.has(b)) throw bad("Not found.", 404);

    // Privacy check: private memorials are visible only to their owner.
    // For everyone else (signed-out or signed-in as a different account)
    // the memorial is treated as "Not found" — so the direct link no
    // longer reveals it. Owners must be signed in to view their own
    // private memorials.
    // The Memorial Garden server may also present its signed per-memorial
    // token (derived from GARDEN_PASSCODE_SECRET) so it can provision a
    // private plot on the owner's behalf. The short MEM-XXXX code alone is
    // never accepted here — only the full 64-char token.
    const gardenToken = (url.searchParams.get("gardenToken") || "").trim().toUpperCase();
    const gardenTokenOk = !!gardenToken && gardenToken === gardenTokenFor(b);
    if (rec && rec.isPrivate && (!me || rec.owner !== me.e) && !gardenTokenOk) {
      throw bad("Not found.", 404);
    }

    if (!c) {
      if (method === "GET") {
        const st = await stats(b);
        if (url.searchParams.get("visit")) { st.v++; await db().setJSON("s/" + b, st); }
        const isMine = !!(me && rec && rec.owner === me.e);
        const tList = await tributes(b);
        // For non-owners, hide pending tributes
        const tFiltered = isMine ? tList : tList.filter(t => !t.pending);
        const photos = rec ? rec.photos.map(i => i.includes("|") ? i.split("|")[1] : `/api/img/${b}/${i}`) : [];
        // Include the memorial owner's plan so the front-end can decide
        // whether to show the Videos tab to visitors (visitors can view
        // videos on paid-plan memorials but can't upload).
        const memOwnerPlan = rec ? await userPlan(rec.owner) : "free";
        // The Host Garden passcode is owner-only: it is included in the
        // payload solely when the signed-in user owns this memorial. Visitors
        // and other signed-in accounts never receive it.
        const gardenPasscode = isMine ? gardenPasscodeFor(b) : "";
        return J({ m: rec ? pub(rec, me) : null, apiVersion: API_VERSION, stats: { c: st.c, v: st.v, t: tFiltered, ev: rec ? rec.events : [], ph: photos, vid: rec ? (Array.isArray(rec.videos) ? rec.videos : []) : [], music: rec?.music||"", musicOn: !!rec?.musicOn, musicVolume: typeof rec?.musicVolume === "number" ? rec.musicVolume : 0.25, tributeMode: rec?.tributeMode||"open", coEditors: rec ? (Array.isArray(rec.coEditors) ? rec.coEditors : []) : [], ownerPlan: memOwnerPlan, gardenPasscode } });
      }
      if (method === "PATCH") {
        const r = await owned(b, me), j = await body();
        const bY = yr(j.b), dY = yr(j.d);
        if (bY > dY) throw bad("Year born must not be after year passed.");
        if (!CATS.has(j.cat)) throw bad("Invalid category.");
        Object.assign(r, { name: str(j.name, 120, 1), b: bY, d: dY, cat: j.cat, story: str(j.story, 5000, 1) });
        await saveRec(r);
        return J({ ok: true });
      }
      if (method === "DELETE") { const r = await owned(b, me, { primaryOnly: true }); await removeMemorial(r.id); return J({ ok: true }); }
      throw bad("Method not allowed.", 405);
    }

    if (c === "candle" && method === "POST") {
      await gate(`candle:${ip}:${b}`, 1, 36e5);
      const st = await stats(b); st.c++; await db().setJSON("s/" + b, st);
      return J({ c: st.c });
    }
    if (c === "tributes") {
      // Approve: POST /memorials/:id/tributes/:key/approve
      if (d && e === "approve" && method === "POST") {
        await owned(b, me);
        const tk = `t/${b}/${d}`;
        const tv = await db().get(tk, { type: "json" });
        if (!tv) throw bad("Tribute not found.", 404);
        tv.pending = false;
        await db().setJSON(tk, tv);
        return J({ ok: true });
      }
      if (method === "POST") {
        await gate("tribute:" + ip, 5, 10 * 60e3);
        const j = await body();
        const n = str(j.n, 60, 1), m = str(j.m, 1000, 1);
        const k = `${Date.now()}-${rid(3)}`;
        const mode = rec?.tributeMode || "open";
        if (mode === "closed") throw bad("Tributes are currently closed for this memorial.", 403);
        const pending = mode === "moderated";
        await db().setJSON(`t/${b}/${k}`, { n, m, pending });
        // Notify owner (non-blocking)
        if (rec) {
          const msg = pending
            ? `${n} submitted a tribute for your approval on the memorial for ${rec.name}.`
            : m;
          tributeEmail(rec.owner, n, rec.name, msg, b, origin).catch(() => {});
        }
        return J({ k, pending }, 201);
      }
      if (method === "DELETE" && d && /^[0-9]+-[a-f0-9]+$/.test(d)) { await owned(b, me); await db().delete(`t/${b}/${d}`); return J({ ok: true }); }
    }
    if (!rec) throw bad("Not found.", 404);
    if (c === "pic" && method === "PUT") {
      const r = await owned(b, me), j = await body();
      if (j.pic) { await putImg(b + "/pic", j.pic); r.pv = Date.now(); } else { await im().delete(b + "/pic"); r.pv = 0; }
      await saveRec(r); return J({ ok: true });
    }
    if (c === "photos") {
      const r = await owned(b, me);
      if (method === "POST") {
        if (r.photos.length >= 12) throw bad("Photo limit reached (12).");
        const j = await body(), pid = rid(5);
        await putImg(`${b}/${pid}`, j.photo);
        r.photos.unshift(pid); await saveRec(r); return J({ id: pid }, 201);
      }
      if (method === "DELETE" && /^[a-z0-9]{1,20}$/.test(d || "")) {
        r.photos = r.photos.filter((x) => x !== d); await im().delete(`${b}/${d}`); await saveRec(r); return J({ ok: true });
      }
    }
    if (c === "events") {
      const r = await owned(b, me);
      if (method === "POST") {
        if (r.events.length >= 100) throw bad("Timeline limit reached.");
        const j = await body();
        r.events.push({ k: `${Date.now()}-${rid(2)}`, y: yr(j.y), t: str(j.t, 100, 1), x: str(j.x || "", 500) });
        await saveRec(r); return J({ ok: true }, 201);
      }
      if (method === "DELETE" && d) { r.events = r.events.filter((e) => e.k !== d); await saveRec(r); return J({ ok: true }); }
    }

    // ---- videos (YouTube links OR Cloudinary uploads) ----
    // Stores video references in r.videos as { k, type, id, url, addedAt }.
    // type === "youtube": id is the YouTube video ID, rendered as iframe embed.
    // type === "cloudinary": id is the full Cloudinary URL, rendered as <video>.
    // RESTRICTIONS:
    //   - Only paid plans (lifetime / family) can add videos.
    //   - YouTube links: unlimited on both Lifetime and Family.
    //   - Device uploads (Cloudinary): Lifetime = max 5, Family = max 20.
    //   - Total videos per memorial: capped at 30 (sanity ceiling).
    if (c === "videos") {
      const r = await owned(b, me);
      if (method === "POST") {
        // Check the memorial owner's plan (not the co-editor's plan —
        // the OWNER's plan determines what features are available).
        const ownerPlan = await userPlan(r.owner);
        if (!isPaidPlan(ownerPlan)) throw bad("Videos are available on the Lifetime and Family plans. Upgrade to add videos.", 403);
        if ((r.videos || []).length >= 30) throw bad("Video limit reached (30). Please remove an existing video first.");
        // Per-plan upload-count limits for Cloudinary (device uploads).
        // YouTube links are unlimited on both paid plans.
        const PLAN_UPLOAD_LIMITS = { lifetime: 5, family: 20 };
        const uploadLimit = PLAN_UPLOAD_LIMITS[ownerPlan] || 0;
        const j = await body();
        const url = str(j.url || "", 1000, 10);
        // Detect the video source:
        // 1. YouTube (watch, youtu.be, embed, shorts)
        // 2. Cloudinary (res.cloudinary.com/...)
        const ytMatch = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
        const cloudMatch = /^https:\/\/res\.cloudinary\.com\/[^/]+\/video\/upload\//.test(url);
        let type, vidKey, vidId;
        if (ytMatch) {
          type = "youtube";
          vidId = ytMatch[1];
          // De-dupe YouTube by video ID
          if ((r.videos || []).some(v => v.type === "youtube" && v.id === vidId)) throw bad("That video is already added to this memorial.");
        } else if (cloudMatch) {
          type = "cloudinary";
          // Enforce per-plan upload-count limit for device uploads.
          // (YouTube links are unlimited on both paid plans.)
          const currentUploads = (r.videos || []).filter(v => v.type === "cloudinary").length;
          if (currentUploads >= uploadLimit) {
            const planLabel = ownerPlan === "family" ? "Family" : "Lifetime";
            const upgradeHint = ownerPlan === "lifetime" ? " Upgrade to the Family plan for 20 uploads." : "";
            throw bad(`Your ${planLabel} plan allows up to ${uploadLimit} uploaded video${uploadLimit === 1 ? "" : "s"} from your device. You already have ${currentUploads}.${upgradeHint}`, 403);
          }
          // Use the full URL as the "id" for Cloudinary videos (rendered in <video src>)
          vidId = url;
          // De-dupe Cloudinary by URL
          if ((r.videos || []).some(v => v.type === "cloudinary" && v.id === vidId)) throw bad("That video is already added to this memorial.");
        } else {
          throw bad("Please paste a valid YouTube link or upload a video file. Supported: YouTube (youtube.com/watch?v=..., youtu.be/..., shorts) or Cloudinary uploads.");
        }
        const key = `v-${Date.now()}-${rid(3)}`;
        r.videos = [...(r.videos || []), { k: key, type, id: vidId, url, addedAt: Date.now() }];
        await saveRec(r);
        return J({ ok: true, k: key }, 201);
      }
      if (method === "DELETE" && d && /^[A-Za-z0-9_-]+$/.test(d)) {
        r.videos = (r.videos || []).filter(v => v.k !== d);
        await saveRec(r);
        return J({ ok: true });
      }
    }
    // ---- co-editors (Family plan feature: invite co-editors per memorial) ----
    // The primary owner can add/remove co-editor emails. Co-editors get full
    // edit access (same as owner) except they cannot delete the memorial or
    // manage co-editors. The owner's plan must be Family to use this feature.
    if (c === "coeditors") {
      const r = await owned(b, me, { primaryOnly: true });
      if (method === "POST") {
        const ownerPlan = await userPlan(r.owner);
        if (!isPaidPlan(ownerPlan) || ownerPlan !== "family") throw bad("Co-editors are available on the Family plan only. Upgrade to invite co-editors.", 403);
        if ((r.coEditors || []).length >= 10) throw bad("Co-editor limit reached (10).");
        const j = await body();
        const email = str(j.email || "", 254, 3).toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad("Please enter a valid email address.");
        if (email === r.owner) throw bad("You cannot add yourself as a co-editor.");
        if ((r.coEditors || []).includes(email)) throw bad("That email is already a co-editor.");
        r.coEditors = [...(r.coEditors || []), email];
        await saveRec(r);
        // Send invitation email (non-blocking, best-effort)
        coEditorInviteEmail(email, r.owner, r.name, origin).catch(() => {});
        return J({ ok: true }, 201);
      }
      if (method === "DELETE" && d) {
        const email = decodeURIComponent(d).toLowerCase();
        r.coEditors = (r.coEditors || []).filter(e => e !== email);
        await saveRec(r);
        return J({ ok: true });
      }
    }

    // ---- dashboard settings (music, visibility, tribute mode) ----
    if (c === "settings" && method === "PATCH") {
      const r = await owned(b, me), j = await body();
      if ("music" in j) r.music = str(j.music || "", 500);
      if ("musicOn" in j) r.musicOn = !!j.musicOn;
      if ("musicVolume" in j) {
        // Accept 0–100 (percent) or 0–1 (fraction); store as a fraction 0–1.
        let v = Number(j.musicVolume);
        if (!Number.isFinite(v)) v = 0.25;
        if (v > 1) v = v / 100; // treat 25 as 25%
        r.musicVolume = Math.max(0, Math.min(1, v));
      }
      if ("isPrivate" in j) r.isPrivate = !!j.isPrivate;
      if ("tributeMode" in j) {
        if (!["open","moderated","closed"].includes(j.tributeMode)) throw bad("Invalid tribute mode.");
        r.tributeMode = j.tributeMode;
      }
      if ("accentColor" in j) {
        const c = String(j.accentColor || "").trim();
        if (c && !/^#[0-9a-fA-F]{6}$/.test(c)) throw bad("Invalid colour — expected a hex value like #0ea5e9.");
        r.accentColor = c;
      }
      await saveRec(r); return J({ ok: true });
    }

    // ---- photo by URL ----
    if (c === "photos" && method === "POST") {
      // already handled above for file uploads; this branch handles URL-only posts
      const r = await owned(b, me);
      if (r.photos.length >= 12) throw bad("Photo limit reached (12).");
      const j = await body();
      if (j.url) {
        // Validate it looks like an image URL
        const u = str(j.url, 1000, 10);
        if (!/^https?:\/\/.+/i.test(u)) throw bad("Please enter a valid https:// URL.");
        const pid = "u-" + rid(5); // prefix 'u-' marks URL-based photos
        r.photos.unshift(pid + "|" + u); // store as "pid|url"
        await saveRec(r); return J({ id: pid }, 201);
      }
    }

    // ---- tribute approve ----
    if (c === "tributes" && d === "approve" && method === "POST") {
      // d is the tribute key when path is /tributes/:key/approve — but our router splits [a,b,c,d]
      // so for /memorials/:id/tributes/:key/approve the segments are [memorials, id, tributes, key]
      // and "approve" would be e — re-read from path
      const [,, , tkey, action] = p;
      await owned(b, me);
      if (!tkey) throw bad("Missing tribute key.");
      const tk = `t/${b}/${tkey}`;
      const t = await db().get(tk, { type: "json" });
      if (!t) throw bad("Tribute not found.", 404);
      t.pending = false;
      await db().setJSON(tk, t);
      return J({ ok: true });
    }

    throw bad("Not found.", 404);
  }

  return async (req, context) => {
    try { return await handle(req, context); }
    catch (e) {
      if (e instanceof HttpError) return J({ error: e.message }, e.status);
      console.error(e);
      return J({ error: "Server error." }, 500);
    }
  };
}
