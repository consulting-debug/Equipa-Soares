// Utilitários partilhados pelas edge functions do chat da Equipa Soares.
import { createClient } from "npm:@supabase/supabase-js@2";

export const db = () =>
  createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

// Origens autorizadas a chamar as funções a partir do browser.
// Definir ALLOWED_ORIGINS nos secrets (ex.: "https://equipasoares.vercel.app,https://www.equipasoares.pt").
export function cors(req: Request): Record<string, string> {
  const allowed = (Deno.env.get("ALLOWED_ORIGINS") ?? "*").split(",").map((s) => s.trim());
  const origin = req.headers.get("origin") ?? "";
  const allow = allowed.includes("*") ? "*" : allowed.includes(origin) ? origin : allowed[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Vary": "Origin",
  };
}

export function json(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json" },
  });
}

export function safeEqual(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// Proteção: nesta fase só se escreve no GHL Sandbox.
export const SANDBOX_LOCATION = "MNMLBHemAaI166c6LJGb";
export function ghlConfig() {
  const token = Deno.env.get("GHL_TOKEN") ?? "";
  const location = Deno.env.get("GHL_LOCATION_ID") ?? SANDBOX_LOCATION;
  const allowProd = Deno.env.get("ALLOW_GHL_PRODUCTION") === "true";
  if (location !== SANDBOX_LOCATION && !allowProd) {
    throw new Error("GHL_LOCATION_ID não é o Sandbox e ALLOW_GHL_PRODUCTION não está ativo.");
  }
  return { token, location };
}

export async function ghl(path: string, init: RequestInit = {}) {
  const { token } = ghlConfig();
  if (!token) throw new Error("GHL_TOKEN não configurado");
  const res = await fetch(`https://services.leadconnectorhq.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Version: "2021-07-28",
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let data: unknown = null;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`GHL ${res.status}: ${typeof data === "string" ? data : JSON.stringify(data)}`.slice(0, 500));
  return data as Record<string, unknown>;
}

export async function checkVisitor(conversationId: string, token: string) {
  if (!conversationId || !token) return false;
  const { data } = await db()
    .from("conversations")
    .select("id")
    .eq("id", conversationId)
    .eq("visitor_token", token)
    .maybeSingle();
  return !!data;
}
