// Criação de leads a partir da conversa (marca [LEAD: ...] escrita pelo bot) e envio para o GHL (Sandbox).
import { db, ghl, ghlConfig } from "./util.ts";

export type LeadInput = {
  conversation_id: string;
  name: string;
  phone: string;
  intent?: string;
  zone?: string;
  budget?: string;
  typology?: string;
  property_ref?: string;
  needs_to_sell?: string;
  consent: boolean;
};

const clean = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);

// [LEAD: nome=Ana Martins | telemovel=+351912345678 | intencao=Comprar | ... | consentimento=sim]
export function extractLeads(text: string): { visible: string; leads: Record<string, string>[] } {
  const leads: Record<string, string>[] = [];
  const visible = text.replace(/\[LEAD:([^\]]*)\]/gi, (_, body: string) => {
    const f: Record<string, string> = {};
    for (const part of body.split("|")) {
      const i = part.indexOf("=");
      if (i < 0) continue;
      const k = part.slice(0, i).trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, "_");
      f[k] = part.slice(i + 1).trim();
    }
    leads.push(f);
    return "";
  }).replace(/\n{3,}/g, "\n\n").trim();
  return { visible, leads };
}

export function leadFromMarker(conversationId: string, f: Record<string, string>): LeadInput {
  return {
    conversation_id: conversationId,
    name: clean(f.nome, 120),
    phone: clean(f.telemovel ?? f.telefone ?? f.phone, 40),
    intent: clean(f.intencao, 60),
    zone: clean(f.zona, 120),
    budget: clean(f.orcamento, 60),
    typology: clean(f.tipologia, 40),
    property_ref: clean(f.imovel ?? f.referencia, 120),
    needs_to_sell: clean(f.precisa_vender, 20),
    consent: /^(sim|yes|true)$/i.test(clean(f.consentimento ?? f.consent, 10)),
  };
}

export function normPhone(p: string) {
  const d = p.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) return d;
  if (d.startsWith("00")) return "+" + d.slice(2);
  return "+351" + d.replace(/\D/g, "");
}

export function validLead(l: LeadInput): string | null {
  if (!l.name) return "sem nome";
  const digits = l.phone.replace(/\D/g, "");
  if (digits.length < 9) return "telemóvel inválido";
  if (!l.consent) return "sem consentimento";
  return null;
}

export async function createLead(l: LeadInput) {
  const sb = db();
  const row = {
    conversation_id: l.conversation_id, name: l.name, phone: normPhone(l.phone), intent: l.intent, zone: l.zone,
    budget: l.budget, property_ref: l.property_ref, needs_to_sell: l.needs_to_sell, consent: l.consent,
  };
  const { data: saved, error } = await sb.from("leads").insert(row).select("id").single();
  if (error) throw error;

  const summary = [
    `Lead do chat do site (${new Date().toLocaleString("pt-PT", { timeZone: "Europe/Lisbon" })})`,
    `Procura: ${l.intent || "-"}`,
    `Zona: ${l.zone || "-"}`,
    `Tipologia: ${l.typology || "-"}`,
    `Orçamento: ${l.budget || "-"}`,
    `Imóvel(is): ${l.property_ref || "-"}`,
    `Precisa de vender: ${l.needs_to_sell || "-"}`,
    `Consentimento: dado na conversa`,
    `Conversa: ${l.conversation_id}`,
  ].join("\n");

  try {
    const { location } = ghlConfig();
    const [firstName, ...rest] = l.name.split(" ");
    const tags = ["site-chat", l.intent && `procura-${l.intent.toLowerCase()}`, /^sim$/i.test(l.needs_to_sell ?? "") && "precisa-vender"].filter(Boolean);
    const up = await ghl("/contacts/upsert", {
      method: "POST",
      body: JSON.stringify({ locationId: location, firstName, lastName: rest.join(" "), phone: row.phone, source: "Site - chat", tags }),
    });
    const contactId = String(((up.contact ?? {}) as Record<string, unknown>).id ?? "");
    if (contactId) await ghl(`/contacts/${contactId}/notes`, { method: "POST", body: JSON.stringify({ body: summary }) });
    await sb.from("leads").update({ ghl_contact_id: contactId, ghl_status: "enviado" }).eq("id", saved.id);
    return { id: saved.id, ghl: "enviado" };
  } catch (e) {
    await sb.from("leads").update({ ghl_status: "erro", ghl_error: String(e).slice(0, 500) }).eq("id", saved.id);
    return { id: saved.id, ghl: "erro" };
  }
}
