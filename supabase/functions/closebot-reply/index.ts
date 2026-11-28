// closebot-reply: o Closebot chama este endereço quando o agente responde (passo "Message Send").
// Configurar no Closebot: POST para .../closebot-reply?secret=<CLOSEBOT_REPLY_SECRET>
// com corpo JSON {"contactId": "@contactId", "message": "@message"}.
import { db, json, safeEqual } from "../_shared/util.ts";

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
  const secret = Deno.env.get("CLOSEBOT_REPLY_SECRET") ?? "";
  const given = new URL(req.url).searchParams.get("secret") ?? req.headers.get("x-reply-secret") ?? "";
  if (!safeEqual(given, secret)) return json(req, { error: "unauthorized" }, 401);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json(req, { error: "json" }, 400); }

  const contactId = pick(body, ["contactId", "contact_id", "contact.id", "state.conversationId", "conversationId"]);
  const message = pick(body, ["message", "body", "text", "reply", "content", "message.body"]);
  if (!contactId || !message) {
    console.error("closebot-reply payload sem contactId/message", JSON.stringify(body).slice(0, 500));
    return json(req, { error: "faltam campos" }, 400);
  }

  const sb = db();
  const { data: conv } = await sb.from("conversations").select("id").eq("id", contactId).maybeSingle();
  if (!conv) return json(req, { error: "conversa desconhecida" }, 404);

  const { error } = await sb.from("messages").insert({ conversation_id: contactId, role: "bot", body: message.slice(0, 4000) });
  if (error) return json(req, { error: error.message }, 500);
  await sb.from("conversations").update({ last_message_at: new Date().toISOString() }).eq("id", contactId);
  return json(req, { ok: true });
});
