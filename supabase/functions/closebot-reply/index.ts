// closebot-reply: o Closebot chama este endereço quando o agente responde (passo "Message Send").
// Configurar no Closebot: POST para .../closebot-reply (opcional: ?secret=<CLOSEBOT_REPLY_SECRET>)
// com corpo JSON {"contact_id": contact_id, "message": ai_reply} (variáveis do Closebot).
import { db, json, safeEqual } from "../_shared/util.ts";
import { createLead, extractLeads, leadFromMarker, validLead } from "../_shared/leads.ts";

function pick(o: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const parts = k.split(".");
    let v: unknown = o;
    for (const p of parts) v = v && typeof v === "object" ? (v as Record<string, unknown>)[p] : undefined;
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(req, { error: "method" }, 405);
  // Proteção: o contactId é o id aleatório (UUID) da conversa, que só o visitante e o Closebot conhecem,
  // e só se aceitam respostas para conversas ativas nas últimas 24 h.
  // Opcional (reforço): se CLOSEBOT_REPLY_SECRET estiver definido, o URL tem de trazer ?secret=<valor>.
  const secret = Deno.env.get("CLOSEBOT_REPLY_SECRET") ?? "";
  const given = new URL(req.url).searchParams.get("secret") ?? req.headers.get("x-reply-secret") ?? "";
  if (secret && !safeEqual(given, secret)) return json(req, { error: "unauthorized" }, 401);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json(req, { error: "json" }, 400); }

  const contactId = pick(body, ["contactId", "contact_id", "contact.id", "state.conversationId", "conversationId"]);
  const message = pick(body, ["message", "body", "text", "reply", "content", "message.body"]);
  if (!contactId || !message) {
    console.error("closebot-reply payload sem contactId/message", JSON.stringify(body).slice(0, 500));
    return json(req, { error: "faltam campos" }, 400);
  }

  const sb = db();
  if (!/^[0-9a-f-]{36}$/i.test(contactId)) return json(req, { error: "conversa desconhecida" }, 404);
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { data: conv } = await sb.from("conversations").select("id").eq("id", contactId).gte("last_message_at", since).maybeSingle();
  if (!conv) return json(req, { error: "conversa desconhecida" }, 404);

  // O bot pode juntar uma marca [LEAD: ...] com os dados pedidos na conversa: grava o lead e não a mostra.
  const { visible, leads } = extractLeads(message);
  for (const f of leads) {
    const lead = leadFromMarker(contactId, f);
    const problem = validLead(lead);
    if (problem) { console.error("lead ignorado:", problem, JSON.stringify(f).slice(0, 300)); continue; }
    try { await createLead(lead); } catch (e) { console.error("createLead", String(e)); }
  }
  if (!visible) return json(req, { ok: true, leads: leads.length });

  const { error } = await sb.from("messages").insert({ conversation_id: contactId, role: "bot", body: visible.slice(0, 4000) });
  if (error) return json(req, { error: error.message }, 500);
  await sb.from("conversations").update({ last_message_at: new Date().toISOString() }).eq("id", contactId);
  return json(req, { ok: true });
});
