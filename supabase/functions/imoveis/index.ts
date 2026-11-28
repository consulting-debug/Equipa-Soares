// imoveis: lê o objeto "Imóveis" do GHL (Sandbox) e devolve só campos públicos.
// GET ?ref=123251183-484  → um imóvel (mesmo reservado, com o estado)
// GET ?negocio=venda&tipo=moradia&tipologia=T3&zona=Loures&max=900000  → lista de disponíveis
import { cors, db, ghl, ghlConfig, json } from "../_shared/util.ts";

const PUBLIC_FIELDS = [
  "referencia", "titulo", "estado", "negocio", "tipo", "tipologia", "preco", "preco_anterior",
  "distrito", "concelho", "freguesia", "zona", "area_util", "area_bruta", "area_total", "terreno",
  "quartos", "casas_de_banho", "piso", "ano_construcao", "lugares_garagem", "elevador",
  "consultor", "link", "destaque", "fotos", "resumo_bot",
];
const MAX_AGE_MS = 15 * 60_000;

function toPublic(p: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const k of PUBLIC_FIELDS) if (p[k] !== undefined && p[k] !== null && p[k] !== "") out[k] = p[k];
  const preco = p.preco as { value?: number } | undefined;
  if (preco && typeof preco === "object") out.preco = preco.value ?? null;
  const ant = p.preco_anterior as { value?: number } | undefined;
  if (ant && typeof ant === "object") out.preco_anterior = ant.value ?? null;
  if (typeof out.fotos === "string") out.fotos = (out.fotos as string).split(/[\s,]+/).filter((u) => u.startsWith("https://"));
  return out;
}

async function refresh() {
  const { location } = ghlConfig();
  const sb = db();
  const rows: { ref: string; data: Record<string, unknown>; estado: string; updated_at: string }[] = [];
  for (let page = 1; page <= 20; page++) {
    const res = await ghl("/objects/custom_objects.imoveis/records/search", {
      method: "POST",
      body: JSON.stringify({ locationId: location, page, pageLimit: 100 }),
    });
    const records = (res.records ?? []) as { properties: Record<string, unknown> }[];
    for (const r of records) {
      const pub = toPublic(r.properties ?? {});
      if (!pub.referencia) continue;
      rows.push({ ref: String(pub.referencia), data: pub, estado: String(pub.estado ?? ""), updated_at: new Date().toISOString() });
    }
    if (records.length < 100) break;
  }
  if (rows.length) await sb.from("imoveis_cache").upsert(rows, { onConflict: "ref" });
  // Imóveis que desapareceram do GHL deixam de ser mostrados.
  const refs = rows.map((r) => r.ref);
  if (refs.length) await sb.from("imoveis_cache").delete().not("ref", "in", `(${refs.map((r) => `"${r}"`).join(",")})`);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const url = new URL(req.url);
  const sb = db();

  try {
    const { data: newest } = await sb.from("imoveis_cache").select("updated_at").order("updated_at", { ascending: false }).limit(1).maybeSingle();
    const stale = !newest || Date.now() - new Date(newest.updated_at).getTime() > MAX_AGE_MS;
    if (stale || url.searchParams.get("refresh") === "1") await refresh();
  } catch (e) {
    console.error("refresh imoveis", String(e));
    // Se o GHL falhar, continua com a cópia que houver.
  }

  const ref = url.searchParams.get("ref");
  if (ref) {
    const { data } = await sb.from("imoveis_cache").select("data").eq("ref", ref).maybeSingle();
    if (!data) return json(req, { error: "não encontrado" }, 404);
    const d = data.data as Record<string, unknown>;
    if (d.estado === "vendido" || d.estado === "retirado") return json(req, { imovel: { referencia: d.referencia, estado: d.estado, titulo: d.titulo } });
    return json(req, { imovel: d });
  }

  const { data } = await sb.from("imoveis_cache").select("data").eq("estado", "disponivel");
  let list = (data ?? []).map((r) => r.data as Record<string, unknown>);
  const f = (k: string) => (url.searchParams.get(k) ?? "").toLowerCase();
  const norm = (v: unknown) => String(v ?? "").toLowerCase();
  if (f("negocio")) list = list.filter((i) => norm(i.negocio) === f("negocio"));
  if (f("tipo")) list = list.filter((i) => norm(i.tipo) === f("tipo"));
  if (f("tipologia")) list = list.filter((i) => norm(i.tipologia) === f("tipologia"));
  if (f("zona")) list = list.filter((i) => [i.zona, i.concelho, i.freguesia, i.distrito].some((v) => norm(v).includes(f("zona"))));
  const max = Number(url.searchParams.get("max") ?? 0);
  if (max > 0) list = list.filter((i) => Number(i.preco ?? 0) <= max);
  const min = Number(url.searchParams.get("min") ?? 0);
  if (min > 0) list = list.filter((i) => Number(i.preco ?? 0) >= min);
  list.sort((a, b) => Number(a.preco ?? 0) - Number(b.preco ?? 0));
  return json(req, { total: list.length, imoveis: list.slice(0, 24) });
});
