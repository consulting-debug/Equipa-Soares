// chat: iniciar conversa, enviar mensagem (reencaminha para o Closebot) e ler novas mensagens.
import { checkVisitor, cors, db, json } from "../_shared/util.ts";

const WELCOME =
  "Olá! Sou o assistente virtual (IA) da Equipa Soares. Diga-me o que procura e mostro-lhe já o que temos. Um consultor da equipa acompanha sempre o seu pedido.";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "method" }, 405);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json(req, { error: "json" }, 400); }
  const action = String(body.action ?? "");
  const sb = db();

  if (action === "start") {
    const { data: conv, error } = await sb
      .from("conversations")
      .insert({ utm: typeof body.utm === "object" ? body.utm : {} })
      .select("id, visitor_token")
      .single();
    if (error) return json(req, { error: error.message }, 500);
    await sb.from("messages").insert({ conversation_id: conv.id, role: "bot", body: WELCOME });
    const { data: msgs } = await sb.from("messages").select("id, role, body, created_at").eq("conversation_id", conv.id).order("id");
    return json(req, { conversation_id: conv.id, token: conv.visitor_token, messages: msgs ?? [] });
  }

  const conversationId = String(body.conversation_id ?? "");
  const token = String(body.token ?? "");
  if (!(await checkVisitor(conversationId, token))) return json(req, { error: "conversa inválida" }, 403);

  if (action === "poll") {
    const after = Number(body.after ?? 0) || 0;
    const { data } = await sb
      .from("messages")
      .select("id, role, body, created_at")
      .eq("conversation_id", conversationId)
      .gt("id", after)
      .order("id")
      .limit(50);
    return json(req, { messages: data ?? [] });
  }

  if (action === "send") {
    const text = String(body.text ?? "").trim().slice(0, 1000);
    if (!text) return json(req, { error: "vazio" }, 400);

    // Limite simples contra abuso: 20 mensagens por minuto por conversa.
    const since = new Date(Date.now() - 60_000).toISOString();
    const { count } = await sb
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("conversation_id", conversationId)
      .eq("role", "user")
      .gte("created_at", since);
    if ((count ?? 0) >= 20) return json(req, { error: "demasiadas mensagens" }, 429);

    const { data: msg, error } = await sb
      .from("messages")
      .insert({ conversation_id: conversationId, role: "user", body: text })
      .select("id")
      .single();
    if (error) return json(req, { error: error.message }, 500);
    await sb.from("conversations").update({ last_message_at: new Date().toISOString() }).eq("id", conversationId);

    const eventUrl = Deno.env.get("CLOSEBOT_EVENT_URL");
    if (!eventUrl) {
      await sb.from("messages").insert({
        conversation_id: conversationId,
        role: "bot",
        body: "(Modo de teste: o Closebot ainda não está ligado. A sua mensagem ficou registada.)",
      });
      return json(req, { ok: true, id: msg.id, closebot: "off" });
    }

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const evToken = Deno.env.get("CLOSEBOT_EVENT_TOKEN");
    if (evToken) headers["Authorization"] = `Bearer ${evToken}`;
    const cbKey = Deno.env.get("CLOSEBOT_API_KEY");
    if (cbKey) headers["X-CB-KEY"] = cbKey;

    try {
      const r = await fetch(eventUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          contactId: conversationId,
          message: text,
          messageId: String(msg.id),
          channel: "site",
          state: { conversationId },
        }),
      });
      if (!r.ok) {
        console.error("Closebot", r.status, (await r.text()).slice(0, 300));
        return json(req, { ok: true, id: msg.id, closebot: "erro" });
      }
    } catch (e) {
      console.error("Closebot fetch", String(e));
      return json(req, { ok: true, id: msg.id, closebot: "erro" });
    }
    return json(req, { ok: true, id: msg.id, closebot: "enviado" });
  }

  return json(req, { error: "ação desconhecida" }, 400);
});
