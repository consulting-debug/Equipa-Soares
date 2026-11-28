// closebot-contact (opcional): passo "Contact Map" do Closebot. Devolve os dados conhecidos do visitante.
// GET .../closebot-contact?secret=<CLOSEBOT_REPLY_SECRET>&id=<contactId>
import { db, json, safeEqual } from "../_shared/util.ts";

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const secret = Deno.env.get("CLOSEBOT_REPLY_SECRET") ?? "";
  if (!safeEqual(url.searchParams.get("secret") ?? req.headers.get("x-reply-secret") ?? "", secret)) {
    return json(req, { error: "unauthorized" }, 401);
  }
  const id = url.searchParams.get("id") ?? "";
  const sb = db();
  const { data: conv } = await sb.from("conversations").select("id, created_at").eq("id", id).maybeSingle();
  if (!conv) return json(req, { error: "not found" }, 404);
  const { data: lead } = await sb
    .from("leads")
    .select("name, phone, intent, zone, budget, property_ref, needs_to_sell")
    .eq("conversation_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const name = (lead?.name ?? "").trim();
  return json(req, {
    id: conv.id,
    firstName: name.split(" ")[0] ?? "",
    lastName: name.split(" ").slice(1).join(" "),
    phone: lead?.phone ?? "",
    tags: ["site-chat", lead ? "lead-qualificado" : "visitante"],
    intent: lead?.intent ?? "",
    zone: lead?.zone ?? "",
    budget: lead?.budget ?? "",
    propertyRef: lead?.property_ref ?? "",
  });
});
