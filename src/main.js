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
const num = (n) => Number(n).toLocaleString("pt-PT", { maximumFractionDigits: 2 });
const euro = (n) => new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(n);
const price = (i) => (i.preco ? euro(i.preco) + (i.negocio === "arrendamento" ? "/mês" : "") : "Preço sob consulta");
const place = (i) => [i.freguesia && i.freguesia.split(",")[0], i.concelho].filter(Boolean).join(", ");
const photo = (i) => (Array.isArray(i.fotos) && i.fotos[0]) || "";
const hdList = (i) => (Array.isArray(i.fotos_hd) && i.fotos_hd.length ? i.fotos_hd : Array.isArray(i.fotos) ? i.fotos : []);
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
      const card = propCard(i, () => openFicha(i.referencia));
      if (i._n > 1) $(".badge", card).textContent = `${i._n} unidades`;
      box.append(card);
    }
  } catch {
    box.replaceChildren(h("div", { class: "empty muted" }, "Diga-nos o que procura e mostramos as opções."));
  }
}

// ---------- conversa ----------
const S = { conv: null, lastId: 0, waitingSince: 0, timer: null };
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
// [IMOVEL:ref]  [IMOVEIS:zona=Loures; tipologia=T3; max=900000]  [OPCOES: A | B | C]
// ([LEAD: ...] é retirada no servidor; [FORMULARIO] já não é usada e é ignorada.)
// O texto e os blocos aparecem pela ordem em que o bot os escreveu (frase do imóvel, depois o cartão).
function renderBot(text) {
  const re = /\[(IMOVEL|IMOVEIS|FORMULARIO|OPCOES|LEAD)(?::([^\]]*))?\]/gi;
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
    if (kind === "OPCOES") options = arg.split("|").map((s) => s.trim()).filter(Boolean);
  }
  bubble(text.slice(last));
  setChips(options || []);
}

function renderMsg(m) {
  S.lastId = Math.max(S.lastId, m.id || 0);
  if (m.role === "user") stream().append(h("div", { class: "msg-user" }, m.body));
  else if (m.role === "system") stream().append(h("div", { class: "msg-system" }, m.body));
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
    const big = hdList(i);
    const ph = h("button", { class: "ph", type: "button", "aria-label": big.length ? `Ver fotos: ${i.titulo}` : `Ver ficha: ${i.titulo}`,
      onclick: () => (big.length ? openViewer(big, 0, { ref: i.referencia }) : openFicha(i.referencia)) },
      h("span", { class: "badge" }, badgeFor(i)),
      Array.isArray(i.fotos) && i.fotos.length > 1 ? h("span", { class: "badge" }, `${i.fotos.length} fotos`) : null);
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
        h("button", { class: "btn", type: "button", onclick: () => send(`Quero visitar o imóvel ${i.referencia}`) }, "Quero visitar"),
        h("button", { class: "btn btn-line", type: "button", onclick: () => openFicha(i.referencia) }, "Ver ficha"),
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
    if (!d.imoveis?.length) { box.replaceChildren(h("div", { class: "notice" }, d.nota || "Um consultor da equipa vai acompanhar a sua procura de forma personalizada e apresentar-lhe opções à medida.")); return; }
    // Hierarquia de recomendações: quando não há o pedido exato, a função explica o que está a mostrar (d.nota).
    box.replaceChildren(...(d.nota ? [h("div", { class: "notice" }, d.nota)] : []), ...d.imoveis.slice(0, 8).map((i) => propCard(i, () => openFicha(i.referencia))));
    scrollDown();
  }).catch(() => box.replaceChildren(h("div", { class: "notice" }, "Não consegui carregar os imóveis.")));
  return box;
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
  try { await ensureConv(); } catch { stream().append(h("div", { class: "msg-system" }, "O chat está indisponível de momento. Envie-nos WhatsApp para o 918 360 813.")); }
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
$("#floater").addEventListener("click", () => openChat());
document.querySelectorAll("[data-say]").forEach((b) => b.addEventListener("click", () => openChat(b.dataset.say)));
$("#back").addEventListener("click", () => {
  if (history.state?.chat) history.back();
  else { history.replaceState(null, "", location.pathname + location.search); closeChat(); }
});
// Endereços: #conversa (chat), #imovel=<ref> (ficha), #imovel=<ref>/foto (fotos em ecrã inteiro).
window.addEventListener("popstate", () => {
  // O visualizador de fotos fecha com o "voltar" do telemóvel, sem mexer no resto.
  if (V.el && !V.el.hidden && !history.state?.viewer) { closeViewer(); return; }
  route();
});
function route() {
  const hsh = decodeURIComponent(location.hash);
  const fm = hsh.match(/^#imovel=([^/]+)/);
  closeViewer();
  if (fm) { if (!fichaOpen(fm[1])) openFicha(fm[1], { push: false }); return; }
  closeFicha(true);
  if (hsh === "#imoveis") { openTodos(); return; }
  closeTodos();
  if (hsh === "#conversa") openChat(); else closeChat();
}

// ---------- todos os imóveis (#imoveis): mosaico com filtros ----------
const T = { list: null, negocio: "", tipo: "" };
const TIPOS = { apartamento: "Apartamentos", moradia: "Moradias", terreno: "Terrenos", loja: "Lojas", escritorio: "Escritórios", armazem: "Armazéns", garagem: "Garagens", predio: "Prédios" };

function openTodos() {
  if (!$("#chat").hidden) { clearTimeout(S.timer); $("#chat").hidden = true; }
  const wasHidden = $("#todos").hidden;
  $("#home").hidden = true;
  $("#todos").hidden = false;
  if (wasHidden) window.scrollTo(0, 0);
  if (!T.list) loadTodos();
}
function closeTodos() {
  if ($("#todos").hidden) return;
  $("#todos").hidden = true;
  $("#home").hidden = false;
  window.scrollTo(0, 0);
}

async function loadTodos() {
  T.list = [];
  try {
    const d = await api("imoveis");
    T.list = (d.imoveis || []).slice().sort((a, b) => Number(b.preco || 0) - Number(a.preco || 0));
  } catch { T.error = true; }
  renderTodos();
}

function chip(label, on, click) {
  return h("button", { type: "button", "aria-pressed": on ? "true" : "false", onclick: click }, label);
}

function renderTodos() {
  const all = T.list || [];
  const tipos = [...new Set(all.map((i) => String(i.tipo || "")).filter(Boolean))];
  const neg = [["", "Todos"], ["venda", "Comprar"], ["arrendamento", "Arrendar"]].filter(([k]) => !k || all.some((i) => i.negocio === k));
  const f = $("#todos-filters");
  f.replaceChildren(
    ...(all.length ? neg.map(([k, l]) => chip(l, T.negocio === k, () => { T.negocio = k; renderTodos(); })) : []),
    ...(tipos.length > 1 ? [h("span", { class: "sep", "aria-hidden": "true" }), ...tipos.map((t) => chip(TIPOS[t] || t, T.tipo === t, () => { T.tipo = T.tipo === t ? "" : t; renderTodos(); }))] : []),
  );
  const shown = all.filter((i) => (!T.negocio || i.negocio === T.negocio) && (!T.tipo || String(i.tipo) === T.tipo));
  const n = shown.length;
  $("#todos-count").textContent = !all.length
    ? (T.error ? "Não foi possível carregar os imóveis agora." : "A carteira está a ser atualizada.")
    : `${n} ${n === 1 ? "imóvel disponível" : "imóveis disponíveis"}`;
  const box = $("#mosaic");
  if (!n) {
    box.replaceChildren(h("div", { class: "mosaic-empty" },
      h("p", {}, all.length ? "Nenhum imóvel com estes filtros." : "Diga-nos o que procura e mostramos-lhe as opções que temos para si."),
      all.length
        ? h("button", { class: "btn btn-line", type: "button", onclick: () => { T.negocio = ""; T.tipo = ""; renderTodos(); } }, "Ver todos")
        : h("button", { class: "btn", type: "button", onclick: () => goChat("Quero ver os imóveis disponíveis") }, "Começar agora")));
    return;
  }
  box.replaceChildren(...shown.map((i) => propCard(i, () => openFicha(i.referencia))));
}

$("#todos-back").addEventListener("click", (e) => {
  e.preventDefault();
  // Veio do "Ver todos": volta atrás no histórico. Abriu o link direto: fica no início.
  if (!T.direct) { history.back(); return; }
  T.direct = false;
  history.replaceState(null, "", location.pathname + location.search);
  closeTodos();
});
T.direct = location.hash === "#imoveis";
window.addEventListener("hashchange", () => { if (location.hash === "#imoveis") route(); });

// Exemplos a rodar na barra do topo.
const examples = ["Ex.: T3 perto de Lisboa até 400 mil", "Ex.: Arrendar T2 em Lisboa", "Ex.: Quanto vale a minha casa?", "Ex.: Moradia com jardim"];
let ex = 0;
setInterval(() => { ex = (ex + 1) % examples.length; $("#hero-q").placeholder = examples[ex]; }, 2600);


// ---------- ficha do imóvel (página por cima do início ou do chat) ----------
const F = { el: null, ref: "", item: null };

function fichaOpen(ref) { return F.el && !F.el.hidden && F.ref === ref; }

function cleanResumo(t) {
  return String(t || "")
    .replace(/\s*Referência [\d-]+\.?/gi, "")
    .replace(/\s*Só para quem procura arrendar\.?/gi, "")
    .replace(/\s*Para o distinguir:[^.]*\.?/gi, "")
    .trim();
}

async function openFicha(ref, opts = {}) {
  if (!F.el) {
    F.el = h("div", { class: "ficha", id: "ficha", role: "dialog", "aria-modal": "true", "aria-label": "Ficha do imóvel", hidden: true });
    document.body.append(F.el);
  }
  F.ref = ref;
  F.el.replaceChildren(h("div", { class: "ficha-loading muted" }, "A abrir o imóvel…"));
  F.el.hidden = false;
  document.body.classList.add("no-scroll");
  if (opts.push !== false) history.pushState({ ficha: ref }, "", `#imovel=${encodeURIComponent(ref)}`);
  const i = await getImovel(ref);
  if (F.ref !== ref) return;
  if (!i || (i.estado && i.estado !== "disponivel")) {
    F.el.replaceChildren(fichaTop(i), h("div", { class: "ficha-body" },
      h("p", {}, i ? `${i.titulo || "Este imóvel"} já não está disponível.` : "Não encontrámos este imóvel."),
      h("button", { class: "btn", type: "button", onclick: () => goChat("Procuro imóveis semelhantes") }, "Ver semelhantes no chat")));
    return;
  }
  F.item = i;
  const fotos = Array.isArray(i.fotos) ? i.fotos : [];
  const big = hdList(i);
  const main = h("button", { class: "ficha-hero", type: "button", "aria-label": "Ver fotos em ecrã inteiro", onclick: () => openViewer(big, 0) },
    fotos.length ? h("span", { class: "count" }, `1 / ${fotos.length}`) : h("span", { class: "count" }, "Sem fotos"));
  if (fotos[0]) main.style.backgroundImage = `url("${fotos[0]}")`;
  const thumbs = fotos.length > 1 ? h("div", { class: "thumbs" }, fotos.map((u, k) => {
    const b = h("button", { type: "button", class: "thumb", "aria-label": `Foto ${k + 1}`, onclick: () => openViewer(big, k) });
    b.style.backgroundImage = `url("${u}")`;
    return b;
  })) : null;

  const facts = [
    ["Tipologia", i.tipologia], ["Área útil", i.area_util && `${num(i.area_util)} m²`], ["Área bruta", i.area_bruta && `${num(i.area_bruta)} m²`],
    ["Quartos", i.quartos], ["Casas de banho", i.casas_de_banho], ["Piso", i.tipo === "apartamento" && i.piso !== undefined ? (Number(i.piso) === 0 ? "R/C" : `${i.piso}.º`) : null],
    ["Elevador", i.elevador === "sim" ? "Sim" : i.elevador === "nao" ? "Não" : null], ["Garagem", i.lugares_garagem ? `${i.lugares_garagem} lugar${i.lugares_garagem > 1 ? "es" : ""}` : null],
    ["Terreno", i.terreno && `${num(i.terreno)} m²`], ["Ano", i.ano_construcao && (Number(i.ano_construcao) > new Date().getFullYear() ? "Construção nova" : i.ano_construcao)],
  ].filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== 0);

  const baixou = i.preco_anterior && Number(i.preco_anterior) > Number(i.preco);
  F.el.replaceChildren(
    fichaTop(i),
    main, thumbs,
    h("div", { class: "ficha-body" },
      h("div", { class: "place" }, `${place(i)} · Ref. ${i.referencia}`),
      h("h1", {}, i.titulo || `${i.tipologia || ""} ${i.tipo || ""}`),
      h("div", { class: "price-row" },
        h("span", { class: "price" }, price(i)),
        baixou ? h("span", { class: "old" }, euro(i.preco_anterior)) : null,
        baixou ? h("span", { class: "badge down" }, "Baixou de preço") : null),
      h("div", { class: "grid" }, facts.map(([k, v]) => h("div", { class: "cell" }, h("div", { class: "k" }, k), h("div", { class: "v" }, String(v))))),
      i.resumo_bot ? h("div", { class: "sobre" }, h("h2", {}, "Sobre este imóvel"), h("p", {}, cleanResumo(i.resumo_bot))) : null,
      i.consultor ? h("div", { class: "consultor" }, h("div", { class: "avatar" }, i.consultor.split(" ").map((x) => x[0]).slice(0, 2).join("")),
        h("div", {}, h("div", { class: "k" }, "Consultor responsável"), h("div", { class: "v" }, i.consultor))) : null,
      i.link ? h("a", { class: "link small", href: i.link, target: "_blank", rel: "noopener" }, "Ver anúncio completo no remax.pt") : null,
    ),
    h("div", { class: "ficha-cta" },
      h("button", { class: "btn btn-line", type: "button", onclick: () => goChat(`Tenho uma pergunta sobre o imóvel ${i.titulo} (ref. ${i.referencia})`) }, "Perguntar"),
      h("button", { class: "btn", type: "button", onclick: () => goChat(`Quero visitar o imóvel ${i.titulo} (ref. ${i.referencia})`) }, "Quero visitar"),
    ),
  );
  F.el.scrollTop = 0;
  $(".ficha-top .back", F.el)?.focus({ preventScroll: true });
}

function fichaTop(i) {
  return h("div", { class: "ficha-top" },
    h("button", { class: "back", type: "button", "aria-label": "Fechar ficha", onclick: () => history.back() },
      h("span", { "aria-hidden": "true" }, "‹")),
    h("div", { class: "logo" }, h("b", {}, "EQUIPA"), h("span", {}, "SOARES")),
    i?.link ? h("button", { class: "btn-ghost small dark", type: "button", onclick: () => share(i) }, "Partilhar") : h("span"));
}

async function share(i) {
  const url = `${location.origin}${location.pathname}#imovel=${encodeURIComponent(i.referencia)}`;
  try { if (navigator.share) await navigator.share({ title: i.titulo, url }); else { await navigator.clipboard.writeText(url); toast("Link copiado"); } } catch { /* cancelado */ }
}

function toast(t) {
  const el = h("div", { class: "toast", role: "status" }, t);
  document.body.append(el);
  setTimeout(() => el.remove(), 2200);
}

function closeFicha(fromRoute = false) {
  if (!F.el || F.el.hidden) return;
  F.el.hidden = true;
  F.ref = "";
  document.body.classList.remove("no-scroll");
  if (!fromRoute && location.hash.startsWith("#imovel=")) history.back();
}

// Fecha a ficha e continua na conversa com a mensagem pedida.
function goChat(text) {
  closeFicha(true);
  history.replaceState(null, "", location.pathname + location.search);
  openChat(text);
}

// ---------- fotos em ecrã inteiro ----------
const V = { el: null, list: [], i: 0, x0: null };

function openViewer(list, i, opts = {}) {
  if (!list.length) return;
  V.list = list; V.i = i; V.ref = opts.ref || "";
  if (!V.el) {
    V.img = h("img", { alt: "" });
    V.count = h("div", { class: "v-count" });
    V.el = h("div", { class: "viewer", role: "dialog", "aria-modal": "true", "aria-label": "Fotos do imóvel", hidden: true },
      h("button", { class: "v-close", type: "button", "aria-label": "Fechar fotos", onclick: () => history.back() }, "×"),
      h("button", { class: "v-nav prev", type: "button", "aria-label": "Foto anterior", onclick: () => stepViewer(-1) }, "‹"),
      V.img,
      h("button", { class: "v-nav next", type: "button", "aria-label": "Foto seguinte", onclick: () => stepViewer(1) }, "›"),
      V.count,
      V.fichaBtn = h("button", { class: "v-ficha btn btn-white", type: "button", onclick: () => { const r = V.ref; closeViewer(); history.replaceState(null, "", location.href.split("#")[0] + "#conversa"); openFicha(r); } }, "Ver ficha do imóvel"));
    V.el.addEventListener("touchstart", (e) => { V.x0 = e.touches[0].clientX; }, { passive: true });
    V.el.addEventListener("touchend", (e) => {
      if (V.x0 === null) return;
      const dx = e.changedTouches[0].clientX - V.x0; V.x0 = null;
      if (Math.abs(dx) > 40) stepViewer(dx < 0 ? 1 : -1);
    });
    document.addEventListener("keydown", (e) => {
      if (!V.el || V.el.hidden) return;
      if (e.key === "ArrowRight") stepViewer(1);
      if (e.key === "ArrowLeft") stepViewer(-1);
      if (e.key === "Escape") history.back();
    });
    document.body.append(V.el);
  }
  V.el.hidden = false;
  V.fichaBtn.hidden = !V.ref;
  document.body.classList.add("no-scroll");
  showViewer();
  history.pushState({ viewer: true }, "", location.href);
}

function stepViewer(d) { V.i = (V.i + d + V.list.length) % V.list.length; showViewer(); }

function showViewer() {
  V.img.src = V.list[V.i];
  V.img.alt = `Foto ${V.i + 1} de ${V.list.length}`;
  V.count.textContent = `${V.i + 1} / ${V.list.length}`;
  [1, -1].forEach((d) => { const im = new Image(); im.src = V.list[(V.i + d + V.list.length) % V.list.length]; });
  const c = F.el && $(".ficha-hero .count", F.el);
  if (c) c.textContent = `${V.i + 1} / ${V.list.length}`;
}

function closeViewer() {
  if (!V.el || V.el.hidden) return;
  V.el.hidden = true;
  if (!F.el || F.el.hidden) document.body.classList.remove("no-scroll");
}

// Arranque (no fim, depois de tudo declarado).
if (location.hash) route();
loadFeatured();
