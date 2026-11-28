// lead: recebe o formulário de qualificação do chat, guarda no Supabase e cria o contacto no GHL (Sandbox).
import { checkVisitor, cors, db, ghl, ghlConfig, json } from "../_shared/util.ts";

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

  const sb = db();
  const { data: saved, error } = await sb.from("leads").insert(lead).select("id").single();
  if (error) return json(req, { error: error.message }, 500);

  const summary = [
    `Lead do chat do site (${new Date().toLocaleString("pt-PT", { timeZone: "Europe/Lisbon" })})`,
    `Procura: ${lead.intent || "-"}`,
    `Zona: ${lead.zone || "-"}`,
    `Orçamento: ${lead.budget || "-"}`,
    `Imóvel: ${lead.property_ref || "-"}`,
    `Precisa de vender: ${lead.needs_to_sell || "-"}`,
    `Conversa: ${conversationId}`,
  ].join("\n");

  // Mensagem visível no chat para o visitante e para o histórico.
  await sb.from("messages").insert({ conversation_id: conversationId, role: "system", body: "Pedido enviado à equipa." });

  try {
    const { location } = ghlConfig();
    const [firstName, ...rest] = lead.name.split(" ");
    const phone = lead.phone.startsWith("+") ? lead.phone : `+351${lead.phone.replace(/\D/g, "")}`;
    const tags = ["site-chat", lead.intent && `procura-${lead.intent.toLowerCase()}`, lead.needs_to_sell === "Sim" && "precisa-vender"].filter(Boolean);
    const up = await ghl("/contacts/upsert", {
      method: "POST",
      body: JSON.stringify({ locationId: location, firstName, lastName: rest.join(" "), phone, source: "Site - chat", tags }),
    });
    const contactId = String(((up.contact ?? {}) as Record<string, unknown>).id ?? "");
    if (contactId) {
      await ghl(`/contacts/${contactId}/notes`, { method: "POST", body: JSON.stringify({ body: summary }) });
    }
    await sb.from("leads").update({ ghl_contact_id: contactId, ghl_status: "enviado" }).eq("id", saved.id);
    return json(req, { ok: true, lead_id: saved.id, ghl: "enviado" });
  } catch (e) {
    await sb.from("leads").update({ ghl_status: "erro", ghl_error: String(e).slice(0, 500) }).eq("id", saved.id);
    // O lead fica guardado no Supabase mesmo que o GHL falhe.
    return json(req, { ok: true, lead_id: saved.id, ghl: "erro" });
  }
});
