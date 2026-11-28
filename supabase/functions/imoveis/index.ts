// imoveis: lê o objeto "Imóveis" do GHL (Sandbox) e devolve só campos públicos.
// GET ?ref=123251183-484  → um imóvel (mesmo reservado, com o estado)
// GET ?negocio=venda&tipo=moradia&tipologia=T3&zona=Loures&max=900000  → lista de disponíveis
// Fotos: o campo "Fotos" do GHL tem os links originais; esta função copia-os para o Storage (bucket "fotos")
// em segundo plano e o site recebe a cópia quando já existe (senão o link original).
import { cors, db, ghl, ghlConfig, json } from "../_shared/util.ts";

const PUBLIC_FIELDS = [
  "referencia", "titulo", "estado", "negocio", "tipo", "tipologia", "preco", "preco_anterior",
  "distrito", "concelho", "freguesia", "zona", "area_util", "area_bruta", "area_total", "terreno",
  "quartos", "casas_de_banho", "piso", "ano_construcao", "lugares_garagem", "elevador",
  "consultor", "link", "destaque", "fotos", "resumo_bot",
];
const MAX_AGE_MS = 15 * 60_000;
const MAX_FOTOS = 10;
const COPY_PER_RUN = 60;
const FOTO_HOSTS = (Deno.env.get("FOTOS_HOSTS") ?? "i.maxwork.pt").split(",").map((s) => s.trim());

function splitFotos(v: unknown): string[] {
  const list = Array.isArray(v) ? v : String(v ?? "").split(/[\s,]+/);
  return list
    .map((u) => String(u).trim())
    .filter((u) => {
      try { const x = new URL(u); return x.protocol === "https:" && FOTO_HOSTS.includes(x.hostname); } catch { return false; }
    })
    .slice(0, MAX_FOTOS);
}

function toPublic(p: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const k of PUBLIC_FIELDS) if (p[k] !== undefined && p[k] !== null && p[k] !== "") out[k] = p[k];
  const preco = p.preco as { value?: number } | undefined;
  if (preco && typeof preco === "object") out.preco = preco.value ?? null;
  const ant = p.preco_anterior as { value?: number } | undefined;
  if (ant && typeof ant === "object") out.preco_anterior = ant.value ?? null;
  out.fotos = splitFotos(p.fotos);
  return out;
}

// Versão grande (1200 px) para as fotos em ecrã inteiro: o servidor da RE/MAX usa /l-view/ em vez de /l-feat/.
const hdOf = (src: string) => src.replace("/l-feat/", "/l-view/");

async function syncFotoRows(rows: { ref: string; data: Record<string, unknown> }[]) {
  const sb = db();
  const { data: existing } = await sb.from("imovel_fotos").select("ref, pos, hd, src");
  const key = (ref: string, pos: number, hd: boolean) => `${ref}#${pos}#${hd ? 1 : 0}`;
  const have = new Map((existing ?? []).map((r) => [key(r.ref, r.pos, r.hd), r.src]));
  const upserts: Record<string, unknown>[] = [];
  const keep = new Set<string>();
  for (const r of rows) {
    (r.data.fotos as string[]).forEach((src, pos) => {
      for (const hd of [false, true]) {
        const s2 = hd ? hdOf(src) : src;
        if (hd && s2 === src) continue;
        keep.add(key(r.ref, pos, hd));
        if (have.get(key(r.ref, pos, hd)) !== s2) upserts.push({ ref: r.ref, pos, hd, src: s2, path: null, copied_at: null, error: null });
      }
    });
  }
  if (upserts.length) await sb.from("imovel_fotos").upsert(upserts, { onConflict: "ref,pos,hd" });
  const stale = (existing ?? []).filter((r) => !keep.has(key(r.ref, r.pos, r.hd)));
  for (const x of stale) await sb.from("imovel_fotos").delete().eq("ref", x.ref).eq("pos", x.pos).eq("hd", x.hd);
}

async function copyMissing() {
  const sb = db();
  const { data: todo } = await sb
    .from("imovel_fotos")
    .select("ref, pos, hd, src")
    .is("path", null)
    .is("error", null)
    .order("hd")
    .order("pos")
    .limit(COPY_PER_RUN);
  for (const f of todo ?? []) {
    try {
      const res = await fetch(f.src);
      const type = res.headers.get("content-type") ?? "";
      if (!res.ok || !type.startsWith("image/")) throw new Error(`HTTP ${res.status} ${type}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > 5 * 1024 * 1024) throw new Error("foto maior que 5 MB");
      const ext = type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg";
      const path = `${f.ref}/${f.hd ? "hd/" : ""}${f.pos}.${ext}`;
      const { error } = await sb.storage.from("fotos").upload(path, bytes, { contentType: type, upsert: true, cacheControl: "604800" });
      if (error) throw error;
      await sb.from("imovel_fotos").update({ path, copied_at: new Date().toISOString() }).eq("ref", f.ref).eq("pos", f.pos).eq("hd", f.hd);
    } catch (e) {
      await sb.from("imovel_fotos").update({ error: String(e).slice(0, 300) }).eq("ref", f.ref).eq("pos", f.pos).eq("hd", f.hd);
    }
  }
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
  await syncFotoRows(rows.filter((r) => r.estado === "disponivel" || r.estado === "reservado"));
}

// Troca os links originais pela cópia no Storage, quando já existe. fotos = cartões; fotos_hd = ecrã inteiro.
async function withFotos(items: Record<string, unknown>[]) {
  const refs = items.map((i) => String(i.referencia)).filter(Boolean);
  if (!refs.length) return items;
  const { data } = await db().from("imovel_fotos").select("ref, pos, hd, src, path").in("ref", refs).not("path", "is", null);
  const base = `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/fotos/`;
  const copied = new Map((data ?? []).map((r) => [`${r.ref}#${r.src}`, base + r.path]));
  return items.map((i) => {
    const src = (i.fotos as string[]) ?? [];
    return {
      ...i,
      fotos: src.map((u) => copied.get(`${i.referencia}#${u}`) ?? u),
      fotos_hd: src.map((u) => copied.get(`${i.referencia}#${hdOf(u)}`) ?? hdOf(u)),
    };
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const url = new URL(req.url);
  const sb = db();

  try {
    const { data: newest } = await sb.from("imoveis_cache").select("updated_at").order("updated_at", { ascending: false }).limit(1).maybeSingle();
    const stale = !newest || Date.now() - new Date(newest.updated_at).getTime() > MAX_AGE_MS;
    if (stale || url.searchParams.get("refresh") === "1") {
      await refresh();
      // @ts-ignore EdgeRuntime existe no Supabase
      EdgeRuntime.waitUntil(copyMissing());
    }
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
    const [full] = await withFotos([d]);
    return json(req, { imovel: full });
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
  return json(req, { total: list.length, imoveis: await withFotos(list.slice(0, 24)) });
});
