// Gera as páginas legais (uma pasta por página) a partir de content/legal/*.md
// e o rodapé comum, que também é aplicado ao index.html.
// Para alterar um texto legal: editar o .md correspondente e publicar (o build corre isto sozinho).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { marked } from "marked";
import { siYoutube, siTiktok, siFacebook, siInstagram } from "simple-icons";

const PAGES = [
  ["resolucao-alternativa-de-litigios", "Resolução Alternativa de Litígios"],
  ["termos-e-condicoes", "Termos e Condições"],
  ["politica-de-privacidade", "Política de Privacidade"],
  ["politica-de-cookies", "Política de Cookies"],
];

const SOCIAL = [
  ["YouTube", "https://www.youtube.com/@equipasoares", siYoutube],
  ["TikTok", "https://www.tiktok.com/@adeliadacruzsoares", siTiktok],
  ["Facebook", "https://www.facebook.com/Well4Well", siFacebook],
  ["Instagram", "https://www.instagram.com/equipasoares.pt/", siInstagram],
];

const icon = (si) =>
  `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="${si.path}"/></svg>`;

const FOOTER = `<footer class="footer">
      <div class="logo"><b>EQUIPA</b><span>SOARES</span></div>
      <div>Remax Reoriente · Av. Capitão Salgueiro Maia, 14D, 1885-091 Moscavide - Portela</div>
      <a class="btn btn-white" href="tel:+351918360813">Ligar agora · 918 360 813</a>
      <div>(+351) 967 165 989</div>
      <nav class="social" aria-label="Redes sociais">
        ${SOCIAL.map(([n, u, si]) => `<a href="${u}" target="_blank" rel="noopener" aria-label="${n}">${icon(si)}</a>`).join("\n        ")}
      </nav>
      <nav class="legal-links" aria-label="Informação legal">
        <a href="/resolucao-alternativa-de-litigios">Resolução Alternativa de Litígios</a>
        <a href="https://www.livroreclamacoes.pt/Inicio/" target="_blank" rel="noopener">Livro de Reclamações online</a>
        <a href="/termos-e-condicoes">Termos e condições</a>
        <a href="/politica-de-privacidade">Política de Privacidade</a>
        <a href="/politica-de-cookies">Política de Cookies</a>
      </nav>
      <div class="dim">AMI 8856 · © Equipa Ricardo Soares - RE/MAX Reoriente</div>
    </footer>`;

// Links externos abrem noutro separador
marked.use({
  renderer: {
    link({ href, tokens }) {
      const text = this.parser.parseInline(tokens);
      const ext = /^https?:/.test(href);
      return `<a href="${href}"${ext ? ' target="_blank" rel="noopener"' : ""}>${text}</a>`;
    },
    table(t) {
      const head = t.header.map((c) => `<th>${this.parser.parseInline(c.tokens)}</th>`).join("");
      const labels = t.header.map((c) => c.text.replace(/"/g, "&quot;"));
      const rows = t.rows.map((r) => `<tr>${r.map((c, k) => `<td data-label="${labels[k]}">${this.parser.parseInline(c.tokens)}</td>`).join("")}</tr>`).join("");
      return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
    },
  },
});

for (const [slug, title] of PAGES) {
  const body = marked.parse(readFileSync(`content/legal/${slug}.md`, "utf8"));
  const html = `<!doctype html>
<html lang="pt-PT">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${title} — Equipa Soares</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@300;400;500;600&family=Cardo:ital@1&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/src/style.css">
</head>
<body class="legal-page">
  <!-- Página gerada por scripts/legais.mjs a partir de content/legal/${slug}.md — não editar aqui -->
  <div class="page">
    <header class="legal-top">
      <a class="logo" href="/" aria-label="Equipa Soares, página inicial"><b>EQUIPA</b><span>SOARES</span></a>
      <a class="btn-ghost small" href="tel:+351918360813">Ligar</a>
    </header>
    <main class="legal">
      <a class="legal-back" href="/">← Voltar ao início</a>
      ${body}
    </main>
    ${FOOTER}
  </div>
</body>
</html>
`;
  mkdirSync(slug, { recursive: true });
  writeFileSync(`${slug}/index.html`, html);
}

// Rodapé da página inicial
const idx = readFileSync("index.html", "utf8");
const out = idx.replace(/<footer class="footer">[\s\S]*?<\/footer>/, FOOTER);
if (out === idx && !idx.includes('class="social"')) throw new Error("Rodapé não encontrado no index.html");
writeFileSync("index.html", out);
console.log("Páginas legais geradas:", PAGES.map((p) => "/" + p[0]).join(" "));
