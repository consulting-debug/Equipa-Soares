import { API } from "./config.js";

// ---------- utilitários ----------
const $ = (s, el = document) => el.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") el.style.cssText = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
};
const euro = (n) => new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(n);
const price = (i) => (i.preco ? euro(i.preco) + (i.negocio === "arrendamento" ? "/mês" : "") : "Preço sob consulta");
const place = (i) => [i.freguesia && i.freguesia.split(",")[0], i.concelho].filter(Boolean).join(", ");
const photo = (i) => (Array.isArray(i.fotos) && i.fotos[0]) || "";
const badgeFor = (i) => (i.negocio === "arrendamento" ? "Arrendamento" : Number(i.ano_construcao) >= new Date().getFullYear() ? "Construção nova" : i.tipologia || i.tipo || "Venda");

async function api(path, body) {
  const res = await fetch(`${API}/${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Erro ${res.status}`), { status: res.status });
  return data;
}

// ---------- imóveis ----------
const cacheImoveis = new Map();
async function getImovel(ref) {
  if (!cacheImoveis.has(ref)) cacheImoveis.set(ref, api(`imoveis?ref=${encodeURIComponent(ref)}`).then((d) => d.imovel).catch(() => null));
  return cacheImoveis.get(ref);
}

function propCard(i, onClick) {
  const ph = h("div", { class: "ph" }, h("span", { class: "badge" }, badgeFor(i)));
  if (photo(i)) ph.style.backgroundImage = `url("${photo(i)}")`;
  return h("button", { class: "prop", type: "button", onclick: onClick },
    ph,
    h("div", { class: "meta" },
      h("div", { class: "place" }, place(i)),
      h("div", { class: "title" }, i.titulo || `${i.tipologia || ""} ${i.tipo || ""}`),
      h("div", { class: "price" }, price(i)),
    ),
  );
}

async function loadFeatured() {
  const box = $("#featured");
  try {
    const d = await api("imoveis");
    box.replaceChildren();
    if (!d.imoveis?.length) { box.append(h("div", { class: "empty muted" }, "Diga-nos o que procura e mostramos as opções.")); return; }
    // Montra: só casas (apartamentos e moradias), um cartão por empreendimento, do mais caro para o mais barato.
    const groups = new Map();
    for (const i of d.imoveis) {
      if (!["apartamento", "moradia"].includes(String(i.tipo))) continue;
      const key = String(i.titulo || i.referencia).toLowerCase();
      const g = groups.get(key);
      if (!g) groups.set(key, { ...i, _n: 1 });
      else if (!photo(g) && photo(i)) groups.set(key, { ...i, _n: g._n + 1 });   // fica a unidade com fotos
      else g._n++;
    }
    const list = [...groups.values()].sort((a, b) => Number(b.preco || 0) - Number(a.preco || 0)).slice(0, 8);
    if (!list.length) { box.append(h("div", { class: "empty muted" }, "Diga-nos o que procura e mostramos as opções.")); return; }
    for (const i of list) {
      const card = propCard(i, () => openChat(`Quero saber mais sobre: ${i.titulo} (ref. ${i.referencia})`, { localRef: i.referencia }));
      if (i._n > 1) $(".badge", card).textContent = `${i._n} unidades`;
      box.append(card);
    }
  } catch {
    box.replaceChildren(h("div", { class: "empty muted" }, "Diga-nos o que procura e mostramos as opções."));
  }
}

// ---------- conversa ----------
const S = { conv: null, lastId: 0, waitingSince: 0, timer: null, ctx: { intent: "", ref: "" }, form: null, leadSent: false };
const SILENT = "Já deixei o meu contacto.";
const stream = () => $("#stream");

function saveConv() { try { localStorage.setItem("es_conv", JSON.stringify(S.conv)); } catch { /* sem armazenamento */ } }
function loadConv() { try { return JSON.parse(localStorage.getItem("es_conv") || "null"); } catch { return null; } }

async function ensureConv() {
  if (S.conv) return;
  const saved = loadConv();
  if (saved?.conversation_id) {
    S.conv = saved;
    try { await poll(true); return; } catch { S.conv = null; S.lastId = 0; stream().replaceChildren(); }
  }
  const utm = Object.fromEntries(new URLSearchParams(location.search));
  const d = await api("chat", { action: "start", utm });
  S.conv = { conversation_id: d.conversation_id, token: d.token };
  saveConv();
  d.messages.forEach(renderMsg);
}

function scrollDown() { const s = stream(); requestAnimationFrame(() => (s.scrollTop = s.scrollHeight)); }

function setChips(list) {
  const box = $("#chips");
  box.replaceChildren(...list.map((t) => h("button", { type: "button", onclick: () => send(t) }, t)));
}

function typing(on) {
  $("#typing")?.remove();
  if (on) { stream().append(h("div", { class: "typing", id: "typing" }, "A escrever…")); scrollDown(); }
}

// Marcas que o bot do Closebot pode escrever (ver docs/closebot.md):
// [IMOVEL:ref]  [IMOVEIS:zona=Loures; tipologia=T3; max=900000]  [FORMULARIO]  [OPCOES: A | B | C]
// O texto e os blocos aparecem pela ordem em que o bot os escreveu (frase do imóvel, depois o cartão).
function renderBot(text) {
  const re = /\[(IMOVEL|IMOVEIS|FORMULARIO|OPCOES)(?::([^\]]*))?\]/gi;
  let options = null, last = 0, m, first = true;
  const bubble = (t) => {
    t = t.replace(/\n{3,}/g, "\n\n").trim();
    if (!t) return;
    stream().append(h("div", { class: "msg-bot" + (first ? "" : " cont") },
      h("div", { class: "avatar", "aria-hidden": "true" }, first ? "ES" : ""), h("div", { class: "bubble" }, t)));
    first = false;
  };
  while ((m = re.exec(text))) {
    bubble(text.slice(last, m.index));
    last = re.lastIndex;
    const kind = m[1].toUpperCase(), arg = (m[2] || "").trim();
    if (kind === "IMOVEL" && arg) stream().append(imovelBlock(arg));
    if (kind === "IMOVEIS") stream().append(listaBlock(arg));
    if (kind === "FORMULARIO") showForm(true);
    if (kind === "OPCOES") options = arg.split("|").map((s) => s.trim()).filter(Boolean);
  }
  bubble(text.slice(last));
  setChips(options || []);
}

function renderMsg(m) {
  S.lastId = Math.max(S.lastId, m.id || 0);
  if (m.role === "user") { if (m.body !== SILENT) stream().append(h("div", { class: "msg-user" }, m.body)); }
  else if (m.role === "system") {
    if (/Pedido enviado/i.test(m.body)) { S.leadSent = true; S.form?.remove(); S.form = null; }
    stream().append(h("div", { class: "msg-system" }, m.body));
  }
  else renderBot(m.body);
  scrollDown();
}

function imovelBlock(ref) {
  const box = h("div", { class: "rich" }, h("div", { class: "body notice" }, "A carregar o imóvel…"));
  getImovel(ref).then((i) => {
    if (!i) { box.replaceChildren(h("div", { class: "body notice" }, `Não encontrei o imóvel ${ref}.`)); return; }
    if (i.estado && i.estado !== "disponivel") {
      box.replaceChildren(h("div", { class: "body notice" }, `${i.titulo || "Este imóvel"} está ${i.estado}. Posso mostrar-lhe semelhantes.`));
      return;
    }
    const ph = h("div", { class: "ph" }, h("span", { class: "badge" }, badgeFor(i)));
    if (photo(i)) ph.style.backgroundImage = `url("${photo(i)}")`;
    const facts = [
      i.tipologia, i.area_util && `${i.area_util} m² úteis`, i.quartos && `${i.quartos} quartos`,
      i.casas_de_banho && `${i.casas_de_banho} WC`, i.lugares_garagem && `${i.lugares_garagem} garagem`,
      i.terreno && `Terreno ${i.terreno} m²`, i.elevador === "sim" && "Elevador",
    ].filter(Boolean);
    box.replaceChildren(ph, h("div", { class: "body" },
      h("div", { class: "place" }, `${place(i)} · Ref. ${i.referencia}`),
      h("div", { class: "title" }, i.titulo),
      h("div", { class: "price" }, price(i)),
      h("div", { class: "facts" }, facts.map((f) => h("span", {}, f))),
      h("div", { class: "actions" },
        h("button", { class: "btn", type: "button", onclick: () => { S.ctx.ref = i.referencia; send(`Quero visitar o imóvel ${i.referencia}`); showForm(); } }, "Quero visitar"),
        i.link && h("a", { class: "btn btn-line", href: i.link, target: "_blank", rel: "noopener" }, "Ver anúncio"),
      ),
    ));
    scrollDown();
  });
  return box;
}

function listaBlock(q) {
  const params = new URLSearchParams();
  q.split(/[;&]/).map((p) => p.split("=").map((s) => s.trim())).forEach(([k, v]) => k && v && params.set(k.toLowerCase(), v));
  const box = h("div", { class: "rich-list" }, h("div", { class: "notice" }, "A procurar…"));
  api(`imoveis?${params}`).then((d) => {
    if (!d.imoveis?.length) { box.replaceChildren(h("div", { class: "notice" }, "Não há imóveis disponíveis com esses critérios neste momento.")); return; }
    box.replaceChildren(...d.imoveis.slice(0, 8).map((i) => propCard(i, () => { S.ctx.ref = i.referencia; send(`Quero saber mais sobre o imóvel ${i.referencia}`); })));
    scrollDown();
  }).catch(() => box.replaceChildren(h("div", { class: "notice" }, "Não consegui carregar os imóveis.")));
  return box;
}

// O formulário aparece sempre no fim da conversa: se o bot o pedir outra vez, o anterior (por preencher) muda para baixo.
function showForm(fromBot = false) {
  if (S.leadSent) {
    if (fromBot) stream().append(h("div", { class: "msg-system" }, "Já recebemos o seu contacto. Um consultor vai ligar-lhe."));
    return;
  }
  if (!S.form) S.form = leadForm();
  stream().append(S.form);   // append move o formulário existente para o fim
  scrollDown();
  setTimeout(() => S.form?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
}

function leadForm() {
  let sell = "";
  const name = h("input", { type: "text", autocomplete: "name", placeholder: "O seu nome" });
  const phone = h("input", { type: "tel", autocomplete: "tel", inputmode: "tel", placeholder: "+351 9__ ___ ___" });
  const consent = h("input", { type: "checkbox" });
  const err = h("div", { class: "err", role: "alert" });
  const yes = h("button", { type: "button", "aria-pressed": "false" }, "Sim");
  const no = h("button", { type: "button", "aria-pressed": "false" }, "Não");
  const pick = (v) => { sell = v; yes.setAttribute("aria-pressed", v === "Sim"); no.setAttribute("aria-pressed", v === "Não"); };
  yes.onclick = () => pick("Sim"); no.onclick = () => pick("Não");
  const submit = h("button", { class: "btn", type: "submit" }, "Marcar visita");

  const form = h("form", { class: "leadform" },
    h("label", { class: "f" }, "Nome", name),
    h("label", { class: "f" }, "Telemóvel", phone),
    h("div", { style: "font-size:13px;font-weight:500" }, "Precisa de vender uma casa para comprar?"),
    h("div", { class: "yn" }, yes, no),
    h("label", { class: "consent" }, consent, "Aceito ser contactado pela Equipa Soares sobre este pedido."),
    err, submit,
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    err.textContent = "";
    submit.disabled = true; submit.textContent = "A enviar…";
    try {
      await ensureConv();
      await api("lead", {
        ...S.conv, name: name.value, phone: phone.value, needs_to_sell: sell, consent: consent.checked,
        intent: S.ctx.intent, property_ref: S.ctx.ref,
      });
      const first = name.value.trim().split(" ")[0];
      S.leadSent = true; S.form = null;
      form.replaceWith(h("div", { class: "done" },
        h("div", { style: "font-size:12px;font-weight:600;letter-spacing:.1em" }, "PEDIDO ENVIADO"),
        h("div", { style: "margin-top:6px" }, `Obrigado, ${first}! Um consultor liga-lhe para combinar o dia e a hora.`),
      ));
      send(SILENT, { silent: true });
    } catch (ex) {
      err.textContent = ex.message || "Não foi possível enviar. Tente de novo.";
      submit.disabled = false; submit.textContent = "Marcar visita";
    }
  });
  return form;
}

async function poll(throwOnAuth = false) {
  if (!S.conv) return;
  try {
    const d = await api("chat", { action: "poll", ...S.conv, after: S.lastId });
    if (d.messages.length) {
      typing(false);
      d.messages.forEach(renderMsg);
      if (d.messages.some((m) => m.role === "bot")) S.waitingSince = 0;
    }
  } catch (e) {
    if (throwOnAuth && e.status === 403) throw e;
  }
  if (S.waitingSince && Date.now() - S.waitingSince > 60_000) { S.waitingSince = 0; typing(false); }
}

function schedule() {
  clearTimeout(S.timer);
  if ($("#chat").hidden) return;
  S.timer = setTimeout(async () => { await poll(); schedule(); }, S.waitingSince ? 1200 : 6000);
}

async function send(text, opts = {}) {
  text = String(text || "").trim();
  if (!text) return;
  if (!S.ctx.intent) S.ctx.intent = /vend/i.test(text) ? "Vender" : /arrend/i.test(text) ? "Arrendar" : /promotor|projeto/i.test(text) ? "Promotor" : /compr|procur|T\d|moradia|apartamento/i.test(text) ? "Comprar" : "";
  setChips([]);
  try {
    await ensureConv();
    const r = await api("chat", { action: "send", ...S.conv, text });
    if (!opts.silent) S.waitingSince = Date.now();
    await poll();
    if (S.waitingSince) typing(true);
    schedule();
    return r;
  } catch (e) {
    stream().append(h("div", { class: "msg-system" }, e.status === 429 ? "Está a escrever muito depressa. Aguarde um momento." : "Não consegui enviar. Verifique a ligação e tente de novo."));
    scrollDown();
  }
}

// Transição animada entre o início e a conversa (o céu da foto passa a ser o topo do chat).
function swapView(fn) {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (document.startViewTransition && !reduce) return document.startViewTransition(fn).updateCallbackDone.catch(() => {});
  fn();
  return Promise.resolve();
}

async function openChat(firstText, opts = {}) {
  if ($("#chat").hidden) {
    await swapView(() => {
      $("#home").hidden = true;
      $("#chat").hidden = false;
      window.scrollTo(0, 0);
    });
  }
  if (location.hash !== "#conversa") history.pushState({ chat: true }, "", "#conversa");
  try { await ensureConv(); } catch { stream().append(h("div", { class: "msg-system" }, "O chat está indisponível de momento. Ligue-nos: 918 360 813.")); }
  schedule();
  if (firstText) {
    await send(firstText);
    if (opts.localRef) { stream().append(imovelBlock(opts.localRef)); scrollDown(); }
  }
  $("#chat-q").focus({ preventScroll: true });
}

function closeChat() {
  clearTimeout(S.timer);
  if ($("#chat").hidden) return;
  swapView(() => {
    $("#chat").hidden = true;
    $("#home").hidden = false;
    window.scrollTo(0, 0);
  });
}

// ---------- ligações da página ----------
$("#hero-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("#hero-q").value; $("#hero-q").value = "";
  openChat(v || "Olá");
});
$("#chat-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("#chat-q").value; $("#chat-q").value = "";
  send(v);
});
document.querySelectorAll("[data-say]").forEach((b) => b.addEventListener("click", () => openChat(b.dataset.say)));
$("#back").addEventListener("click", () => {
  if (history.state?.chat) history.back();
  else { history.replaceState(null, "", location.pathname + location.search); closeChat(); }
});
window.addEventListener("popstate", () => { if (location.hash !== "#conversa") closeChat(); else openChat(); });

// Exemplos a rodar na barra do topo.
const examples = ["Ex.: T3 perto de Lisboa até 400 mil", "Ex.: Arrendar T2 em Lisboa", "Ex.: Quanto vale a minha casa?", "Ex.: Moradia com jardim"];
let ex = 0;
setInterval(() => { ex = (ex + 1) % examples.length; $("#hero-q").placeholder = examples[ex]; }, 2600);

if (location.hash === "#conversa") openChat();
loadFeatured();
