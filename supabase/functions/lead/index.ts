// lead: recebe o formulário de qualificação do chat, guarda no Supabase e cria o contacto no GHL (Sandbox).
import { checkVisitor, cors, json } from "../_shared/util.ts";
import { createLead } from "../_shared/leads.ts";

const clean = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "method" }, 405);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json(req, { error: "json" }, 400); }

  const conversationId = clean(b.conversation_id, 64);
  if (!(await checkVisitor(conversationId, clean(b.token, 64)))) return json(req, { error: "conversa inválida" }, 403);

  const lead = {
    conversation_id: conversationId,
    name: clean(b.name, 120),
    phone: clean(b.phone, 40).replace(/[^\d+ ]/g, ""),
    intent: clean(b.intent, 60),
    zone: clean(b.zone, 120),
    budget: clean(b.budget, 60),
    property_ref: clean(b.property_ref, 60),
    needs_to_sell: clean(b.needs_to_sell, 20),
    consent: b.consent === true,
  };
  if (!lead.name || lead.phone.replace(/\D/g, "").length < 9) return json(req, { error: "Nome e telemóvel são obrigatórios." }, 400);
  if (!lead.consent) return json(req, { error: "É preciso aceitar ser contactado." }, 400);

  // Mesma gravação que a da conversa (formulário guardado como alternativa; o site já não o usa).
  try {
    const r = await createLead({ ...lead, typology: "" });
    return json(req, { ok: true, lead_id: r.id, ghl: r.ghl });
  } catch (e) {
    return json(req, { error: String(e) }, 500);
  }
});
