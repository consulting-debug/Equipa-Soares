// Criação de leads a partir da conversa (marca [LEAD: ...] escrita pelo bot) e envio para o GHL (Sandbox).
import { db, ghl, ghlConfig, SANDBOX_LOCATION } from "./util.ts";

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

// ---- Correspondência com as listas de opções dos campos do GHL ----
const INTENCAO = ["Comprar e vender", "Comprar", "Vender", "Investir", "Pôr a arrendar", "Arrendar"];
const ZONAS = ["Lisboa", "Loures", "Odivelas", "Amadora", "Oeiras", "Sintra", "Cascais", "Vila Franca de Xira", "Almada", "Seixal"];
const TIPOLOGIAS = ["T0", "T1", "T2", "T3", "T4", "Moradia", "Terreno", "Prédio", "Comercial"];
const fold = (v: string) => v.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

function pick(v: string | undefined, options: string[]) {
  if (!v) return undefined;
  const f = fold(v);
  return options.find((o) => fold(o) === f) ?? options.find((o) => f.includes(fold(o)));
}
function pickMany(v: string | undefined, options: string[], other?: string) {
  if (!v) return undefined;
  const f = fold(v);
  const out = options.filter((o) => f.includes(fold(o)));
  if (/\bt\s?([5-9])/.test(f)) out.push("T5+");
  if (!out.length && other) out.push(other);
  return out.length ? out : undefined;
}
function escalao(v: string | undefined) {
  if (!v) return undefined;
  const f = fold(v).replace(/\s/g, "").replace(",", ".");
  const m = f.match(/([\d.]+)(milhao|milhoes|m\b|mil|k)?/);
  if (!m) return undefined;
  let n = parseFloat(m[1].replace(/\.(?=\d{3}\b)/g, ""));
  if (/milh|^m$/.test(m[2] ?? "")) n *= 1_000_000; else if (m[2]) n *= 1000; else if (n < 10000) n *= 1000;
  if (!n) return undefined;
  if (n <= 200_000) return "Até 200 mil";
  if (n <= 300_000) return "201 a 300 mil";
  if (n <= 400_000) return "301 a 400 mil";
  if (n <= 500_000) return "401 a 500 mil";
  if (n <= 750_000) return "501 a 750 mil";
  if (n <= 1_000_000) return "751 mil a 1 milhão";
  return "Mais de 1 milhão";
}

// Os IDs dos campos mudam entre Sandbox e produção: resolve-se pelo nome técnico (fieldKey) em cada conta.
// Se a chave do GHL tiver a permissão "locations/customFields.readonly", lê-se a lista da conta;
// se não, usa-se esta tabela (IDs do Sandbox) ou a do secret GHL_FIELD_IDS (JSON {fieldKey: id}) em produção.
const SANDBOX_FIELD_IDS: Record<string, string> = {
  "contact.canal": "zW9CO3XyndqO0zKfMRXH",
  "contact.fonte": "uakQ9aQdgBJsFGCvxYnW",
  "contact.intencao": "aXeqmSDnhisyWsY7roqM",
  "contact.zona": "T4vuMk3RDSEKsEp3vgMi",
  "contact.tipologia": "xTkMwaZ0Yr1arobuOYyx",
  "contact.oramento_mximo_escalo": "nRMJ7ntyJuE7hSPQzfuT",
  "contact.imvel_de_interesse_referncia": "8gUOx3cUgoSrPy2fy2IG",
  "contact.precisa_de_vender_para_comprar": "gfbXJ7ah0ZSsrSEgrF1J",
  "contact.key_insights": "Bwo3UwDdDpUCbXWguJcp",
  "contact.data_do_consentimento": "U0xSZO71v5pJ6v4eDAdA",
  "contact.origem_do_consentimento": "nKFYVTLp0NO36HIckEBa",
};
let fieldIds: { location: string; map: Record<string, string> } | null = null;
async function toCustomFields(location: string, values: Record<string, unknown>) {
  if (!fieldIds || fieldIds.location !== location) {
    let map: Record<string, string> = {};
    try {
      const r = await ghl(`/locations/${location}/customFields?model=contact`);
      for (const f of (r.customFields ?? []) as { id: string; fieldKey: string }[]) map[f.fieldKey] = f.id;
    } catch (e) {
      const env = Deno.env.get("GHL_FIELD_IDS");
      map = env ? JSON.parse(env) : location === SANDBOX_LOCATION ? SANDBOX_FIELD_IDS : {};
      console.warn("customFields: a usar tabela fixa", String(e).slice(0, 120));
    }
    fieldIds = { location, map };
  }
  return Object.entries(values)
    .filter(([k, v]) => v !== undefined && v !== "" && fieldIds!.map[k])
    .map(([k, v]) => ({ id: fieldIds!.map[k], field_value: v }));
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
    const intent = pick(l.intent, INTENCAO);
    const qualified = !!intent && !!(l.zone || l.typology || l.property_ref || l.budget);
    const tags = [
      "site-chat",
      l.intent && `procura-${l.intent.toLowerCase()}`,
      /^sim$/i.test(l.needs_to_sell ?? "") && "precisa-vender",
      qualified && "bot-qualificada",
    ].filter(Boolean);

    // Mesmos campos que o Closebot preenche nos outros canais, para os automatismos ENT/NOT/SLA reagirem igual.
    const today = new Date().toISOString().slice(0, 10);
    const fields: Record<string, unknown> = {
      "contact.canal": "Chat do site",
      "contact.fonte": "Site e landing page",
      "contact.intencao": intent,
      "contact.zona": pickMany(l.zone, ZONAS, "Outra"),
      "contact.tipologia": pickMany(l.typology, TIPOLOGIAS),
      "contact.oramento_mximo_escalo": escalao(l.budget),
      // O campo só aceita UMA referência (lida pela escala, pela página dos consultores e pelo CPCV): fica a primeira.
      // A lista completa vai no resumo (Key insights, linha "Imóvel(is):"), de onde a página dos consultores liga as restantes.
      "contact.imvel_de_interesse_referncia": (l.property_ref ?? "").match(/\d{6,12}-\d{1,6}/)?.[0] || undefined,
      "contact.precisa_de_vender_para_comprar": pick(l.needs_to_sell, ["Sim", "Não", "Não sabe"]),
      "contact.key_insights": summary,
      "contact.data_do_consentimento": today,
      "contact.origem_do_consentimento": "Chat do site (assistente de IA) — contacto por um consultor",
    };
    const customFields = await toCustomFields(location, fields);

    const up = await ghl("/contacts/upsert", {
      method: "POST",
      body: JSON.stringify({ locationId: location, firstName, lastName: rest.join(" "), phone: row.phone, source: "Site - chat", tags, customFields }),
    });
    const contactId = String(((up.contact ?? {}) as Record<string, unknown>).id ?? "");
    if (contactId) {
      // O resumo vai no campo "Key insights"; a nota é criada pelo ENT-04, como nos outros canais.
      // Por último, a etiqueta da passagem: dispara NOT-01 (aviso ao consultor) e ENT-04 (oportunidade).
      // Vai depois dos campos para os automatismos já encontrarem a Intenção preenchida.
      await ghl(`/contacts/${contactId}/tags`, { method: "POST", body: JSON.stringify({ tags: ["handover-pedido"] }) });
    }
    await sb.from("leads").update({ ghl_contact_id: contactId, ghl_status: "enviado" }).eq("id", saved.id);
    return { id: saved.id, ghl: "enviado" };
  } catch (e) {
    await sb.from("leads").update({ ghl_status: "erro", ghl_error: String(e).slice(0, 500) }).eq("id", saved.id);
    return { id: saved.id, ghl: "erro" };
  }
}
