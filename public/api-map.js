/* ════════════════════════════════════════════════════════════════════
 * « Test complet API » : carte interactive des routes de la spec.
 *
 *  - Chaque route est un nœud d'un graphe (simulation de forces, glisser / zoomer / déplacer).
 *  - Un lien = « ce champ de la réponse de la route A alimente ce paramètre de la route B ».
 *    Les liens sont pré-remplis automatiquement (rapprochement des noms de champs), puis
 *    modifiables : choix de la source dans une liste, ou création en tirant depuis le point
 *    de sortie d'un nœud vers un autre.
 *  - Les données introuvables via l'API sont listées (« Données initiales ») avec les routes
 *    qui en ont besoin ; leurs valeurs se saisissent avant le lancement, par cible.
 *  - L'exécution suit l'ordre des dépendances. Les routes en écriture sont grisées et non
 *    appelées hors développement.
 *
 * La carte (positions, routes actives, liens) est commune à une VERSION DE SPEC (pas à un
 * environnement) et s'exporte / s'importe en JSON. Les valeurs initiales, elles, sont
 * propres à la cible (les codes diffèrent d'un environnement à l'autre) et ne sont pas exportées.
 *
 * Dépend des globales d'index.html : detectedRoutes, cachedYamlContent, specVersionSelect, specFile,
 * activeSourceBadge, targetUrlInput, clientIdInput, clientSecretInput, scopeInput, currentEnv, tr,
 * getResultCategory, showConfirmModal, saveTargetConfig ; et de window.Auth.
 * ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const LS_DOCS = 'validator_apimap_docs';             // { [specKey]: doc }
  const LS_INITIALS = 'validator_apimap_initials';     // { [targetUrl]: { [name]: value } }
  const FULL_ID = 'full-api-test';
  const NODE_W = 184;
  const NODE_H = 34;
  const READ_ONLY_NAME = /^(find|read|search|check|try|generate|print|get|calculate|bestSeat|crossSell|upSell)/i;
  const ARR = { arr: true };    // jeton « élément de tableau » dans les chemins analysés

  // Nœud virtuel « Offre horodatée » : retrouve, comme la vue Scénarios, une offre à séance horaire
  // en parcourant les familles (findParentFamilies → readParentFamily → findOfferCodesByFamily →
  // classification de chaque offre). Il alimente les routes de calendrier / performances.
  const DISC_KEY = 'AUTO /discover/timedOffer';
  const DISC_OUTPUTS = ['familyCode', 'offerCode', 'performanceCode', 'date', 'dateFrom', 'dateTo', 'productCode', 'productCodes', 'quotaCode'];
  const DISC_LINKED = DISC_OUTPUTS.filter((n) => n !== 'familyCode');
  const CALENDAR_PATH = /(Calendar|Performance|FirstAvailableDate|Quota)/i;

  const METHOD_FILL = { AUTO: '#a78bfa', GET: '#34d399', POST: '#38bdf8', PUT: '#fbbf24', DELETE: '#fb7185', PATCH: '#c084fc' };
  const STATUS_FILL = {
    idle: '#475569', running: '#22d3ee', ok: '#34d399', warn: '#fbbf24', fail: '#fb7185',
    blocked: '#94a3b8', skipped: '#64748b', off: '#334155',
  };
  const STATUS_LABEL = {
    idle: ['am.st.idle', 'En attente'], running: ['am.st.running', 'En cours'], ok: ['am.st.ok', 'OK'],
    warn: ['am.st.warn', 'Avertissements'], fail: ['am.st.fail', 'Échec'], blocked: ['am.st.blocked', 'Bloquée'],
    skipped: ['am.st.skipped', 'Ignorée (écriture)'], off: ['am.st.off', 'Désactivée'],
  };

  const $ = (id) => document.getElementById(id);
  const T = (k, f, v) => (typeof tr === 'function' ? tr(k, f, v) : f);
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const SVGNS = 'http://www.w3.org/2000/svg';

  const M = {
    active: false, built: false, loading: false, loadError: '',
    specKey: '', sig: '',
    nodes: new Map(), edges: [], doc: null, prodList: [], viewReady: false,
    tab: 'node', initFilter: 'all', sel: null, hover: null, search: '', hiddenTags: new Set(), lastView: 'body',
    view: { x: 0, y: 0, k: 1 }, userMoved: false, alpha: 0, simOn: true, raf: 0,
    gesture: null,
    running: false, stop: false, fitted: false, notice: '',
    ioCache: new Map(),
  };

  // ── Utilitaires ───────────────────────────────────────────────────
  const routeKey = (r) => `${r.method.toUpperCase()} ${r.path}`;
  const lastSeg = (p) => String(p).split('/').filter(Boolean).pop() || p;
  const shortName = (key) => { const i = key.indexOf(' '); return `${key.slice(0, i)} ${lastSeg(key.slice(i + 1))}`; };
  const linkKey = (toKey, name) => `${toKey}|${name}`;
  const splitLinkKey = (k) => { const i = k.lastIndexOf('|'); return [k.slice(0, i), k.slice(i + 1)]; };
  function readJson(key) { try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch { return {}; } }
  function writeJson(key, obj) { try { localStorage.setItem(key, JSON.stringify(obj)); } catch { /* ignore */ } }
  const isMutating = (r) => r.method.toUpperCase() !== 'GET' && !READ_ONLY_NAME.test(lastSeg(r.path));
  const routeAllowed = (r) => !window.Auth || !window.Auth.isAllowed || window.Auth.isAllowed('routes', routeKey(r));

  function tagHue(tag) {
    let h = 0;
    for (let i = 0; i < tag.length; i++) h = (h * 31 + tag.charCodeAt(i)) % 360;
    return h;
  }
  const tagColor = (tag) => `hsl(${tagHue(tag)} 65% 58%)`;

  function currentSpecKey() {
    const v = typeof specVersionSelect !== 'undefined' && specVersionSelect ? specVersionSelect.value : '';
    if (v) return v;
    const f = typeof specFile !== 'undefined' && specFile && specFile.files ? specFile.files[0] : null;
    if (f) return f.name;
    const b = typeof activeSourceBadge !== 'undefined' && activeSourceBadge ? activeSourceBadge.textContent.trim() : '';
    return b || 'spec';
  }

  function targetUrl() { return targetUrlInput.value.trim(); }
  function isDevEnv() { return currentEnv() === 'dev'; }
  function nodeEnabled(key) { const d = M.doc && M.doc.nodes[key]; return !d || d.enabled !== false; }
  function nodeSkipped(n) { return n.mutating && !isDevEnv(); }

  // ── Valeurs initiales (par cible) ─────────────────────────────────
  function initials() { const u = targetUrl(); return u ? (readJson(LS_INITIALS)[u] || {}) : {}; }
  function setInitial(name, value) {
    const u = targetUrl();
    if (!u) return;
    const all = readJson(LS_INITIALS);
    all[u] = all[u] || {};
    if (value === '') delete all[u][name]; else all[u][name] = value;
    if (!Object.keys(all[u]).length) delete all[u];
    writeJson(LS_INITIALS, all);
  }
  function initialValue(name) {
    const v = initials()[name];
    if (v !== undefined && v !== '') return v;
    return name === 'locale' ? 'fr-FR' : '';
  }

  // ── Modèle ────────────────────────────────────────────────────────
  function defaultOf(p) {
    const d = p.example ?? (p.schema && (p.schema.example ?? p.schema.default));
    if (d !== undefined && d !== null) return String(d);
    return p.name === 'locale' ? 'fr-FR' : '';
  }

  function inputsOf(route) {
    const list = (route.parameters || []).filter((p) => p.in === 'path' || p.in === 'query')
      .slice().sort((a, b) => (a.in === b.in ? 0 : a.in === 'path' ? -1 : 1));
    const inputs = list.map((p) => ({
      name: p.name, kind: p.in, required: !!p.required, def: defaultOf(p),
      type: (p.schema && p.schema.type) || 'string', desc: p.description || '',
    }));
    const names = new Set(inputs.map((i) => i.name));
    if (route.hasBody && route.bodyTemplate) {
      for (const m of route.bodyTemplate.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)) {
        if (!names.has(m[1])) { names.add(m[1]); inputs.push({ name: m[1], kind: 'body', required: true, def: '', type: 'string', desc: '' }); }
      }
    }
    return inputs;
  }

  const needsValue = (i) => i.required && i.def === '';   // doit venir d'un lien ou d'une valeur initiale

  function buildModel(ioRoutes) {
    const ioMap = new Map((ioRoutes || []).map((r) => [r.key, r]));
    M.nodes = new Map();
    (typeof detectedRoutes !== 'undefined' ? detectedRoutes : []).forEach((r) => {
      if (!routeAllowed(r)) return;
      const key = routeKey(r);
      const io = ioMap.get(key);
      M.nodes.set(key, {
        key, route: r, method: r.method.toUpperCase(), path: r.path, tag: r.tag || '—', summary: r.summary || '',
        inputs: inputsOf(r), outputs: io ? io.outputs : [], mutating: isMutating(r),
        x: 0, y: 0, vx: 0, vy: 0, status: 'idle', last: null, el: null,
      });
    });
    // Nœud virtuel de découverte (uniquement si les fonctions de la vue Scénarios sont disponibles)
    if (M.nodes.size && typeof enumerateFamilyCodes === 'function' && typeof classifyOffer === 'function' && typeof firstProductOf === 'function') {
      M.nodes.set(DISC_KEY, {
        key: DISC_KEY, route: null, method: 'AUTO', path: '/discover/timedOffer', tag: T('am.discTag', 'Découverte'),
        summary: T('am.discSummary', "Cherche une offre horodatée dans les familles (comme en vue Scénarios) : offre, séance, date, produit."),
        inputs: [], outputs: DISC_OUTPUTS.map((p) => ({ path: p, type: 'string' })), mutating: false, virtual: true,
        x: 0, y: 0, vx: 0, vy: 0, status: 'idle', last: null, el: null,
      });
    }

    // Liste des champs de réponse avec leur « racine » de nom (voir stemOf / outStem)
    M.prodList = [];
    for (const n of M.nodes.values()) {
      for (const o of n.outputs) {
        M.prodList.push({ from: n.key, path: o.path, type: o.type, leaf: o.path.split('.').pop().replace(/\[\]/g, ''), stem: outStem(o.path) });
      }
    }
  }

  function reqCount(n) { return n.inputs.filter(needsValue).length; }

  // ── Rapprochement des noms ────────────────────────────────────────
  // « Racine » d'un nom : minuscule, sans suffixe Code(s)/Id(s), au singulier.
  // parentFamilyCode, parentFamilies → « parentfamily » ; offerCode, offerRefs → « offer ».
  const singular = (s) => s.replace(/ies$/, 'y').replace(/s$/, '');
  const stemOf = (name) => singular(String(name).toLowerCase().replace(/(codes?|ids?)$/, ''));
  // Racine d'un champ de réponse. Une feuille générique (« code », « id ») prend celle de son parent
  // (offerRefs[].code → « offer »).
  function outStem(path) {
    const segs = path.replace(/\[\]/g, '').split('.');
    let s = stemOf(segs[segs.length - 1]);
    if (s === '' && segs.length > 1) s = stemOf(segs[segs.length - 2]).replace(/ref$/, '');
    return s;
  }
  // 3 = même nom, 2 = même racine, 1.5 = racine qui se termine par celle du paramètre (childFamilyCodes → family)
  function matchKind(name, prod) {
    const stem = stemOf(name);
    if (stem.length < 3) return 0;
    if (prod.leaf === name) return 3;
    if (prod.stem === stem) return 2;
    if (stem.length >= 4 && prod.stem.endsWith(stem)) return 1.5;
    return 0;
  }
  // Seuls les paramètres de type code / id sont reliés automatiquement : les noms génériques
  // (value, key, sortBy…) donneraient des liens sans rapport. Les autres restent liables à la main.
  const autoEligible = (inp) => /(code|codes|id|ids)$/i.test(inp.name) && stemOf(inp.name).length >= 3;

  // Sources possibles pour une entrée, classées par pertinence.
  function candidates(node, input) {
    const stem = stemOf(input.name);
    const out = [];
    for (const p of M.prodList) {
      if (p.from === node.key) continue;
      const kind = matchKind(input.name, p);
      if (!kind) continue;
      const src = M.nodes.get(p.from);
      let s = kind;
      if (src.method === 'GET') s += 2;
      if (src.mutating) s -= node.mutating ? 1 : 5;   // une lecture ne doit pas dépendre d'une écriture
      if (/^(find|search|read)/i.test(lastSeg(src.path))) s += 1;
      if (src.tag === node.tag) s += 1;
      if (lastSeg(src.path).toLowerCase().replace(/ies/g, 'y').includes(stem)) s += 2;   // nom de route parlant (readFamily → family)
      if (src.inputs.some((i) => stemOf(i.name) === stem)) s -= 3;   // source qui a elle-même besoin de cette donnée
      s -= 0.5 * reqCount(src);
      s -= 0.3 * (p.path.split('.').length - 1);
      out.push({ from: p.from, path: p.path, type: p.type, score: s });
    }
    return out.sort((a, b) => b.score - a.score || (a.from + a.path).localeCompare(b.from + b.path));
  }

  // Routes capables de fournir une donnée de ce nom (pour l'onglet « Données initiales »)
  function producersOf(name) {
    return M.prodList.filter((p) => matchKind(name, p) > 0);
  }

  function outAdjacency() {
    const out = new Map();
    for (const [k, l] of Object.entries(M.doc.links)) {
      if (!l || l.none) continue;
      const [to] = splitLinkKey(k);
      if (!out.has(l.from)) out.set(l.from, new Set());
      out.get(l.from).add(to);
    }
    return out;
  }
  function reaches(out, start, target) {
    const seen = new Set([start]);
    const stack = [start];
    while (stack.length) {
      const cur = stack.pop();
      if (cur === target) return true;
      for (const nx of (out.get(cur) || [])) if (!seen.has(nx)) { seen.add(nx); stack.push(nx); }
    }
    return false;
  }
  // Ajouter from → to crée-t-il un cycle ? (to atteint déjà from)
  const wouldCycle = (out, from, to) => from === to || reaches(out, to, from);

  // Route liée au calendrier / aux séances : nom de route évocateur, ou entrée « performanceCode ».
  const calendarRelated = (n) => CALENDAR_PATH.test(lastSeg(n.path)) || n.inputs.some((i) => i.name === 'performanceCode');

  // Liens automatiques : uniquement pour les entrées obligatoires sans valeur par défaut.
  // Les choix manuels (y compris « aucune source ») sont conservés.
  function deriveAuto() {
    const out = outAdjacency();
    // Retirer d'abord les anciens liens auto pour les recalculer.
    for (const [k, l] of Object.entries(M.doc.links)) {
      if (l && l.auto) {
        const [to] = splitLinkKey(k);
        if (out.get(l.from)) out.get(l.from).delete(to);
        delete M.doc.links[k];
      }
    }
    const order = Array.from(M.nodes.values()).sort((a, b) => a.key.localeCompare(b.key));

    // Routes de calendrier : leurs entrées offre / séance / date viennent de l'offre horodatée
    // découverte, même si elles sont facultatives (ex. offerCode de findCalendarDays).
    if (M.nodes.has(DISC_KEY)) {
      for (const n of order) {
        if (n.virtual || !calendarRelated(n)) continue;
        for (const inp of n.inputs) {
          if (!DISC_LINKED.includes(inp.name)) continue;
          // Le produit n'a de sens que pour les routes qui prennent aussi une séance (performanceCode)
          if (/^productCodes?$/.test(inp.name) && !n.inputs.some((i) => i.name === 'performanceCode')) continue;
          const k = linkKey(n.key, inp.name);
          if (!M.doc.links[k]) M.doc.links[k] = { from: DISC_KEY, path: inp.name, auto: true };
        }
      }
    }

    const out2 = outAdjacency();
    for (const n of order) {
      for (const inp of n.inputs) {
        if (!needsValue(inp) || !autoEligible(inp)) continue;
        const k = linkKey(n.key, inp.name);
        if (M.doc.links[k]) continue;
        const pick = candidates(n, inp).find((c) => c.score > 2 && !M.nodes.get(c.from).virtual && !wouldCycle(out2, c.from, n.key));
        if (pick) {
          M.doc.links[k] = { from: pick.from, path: pick.path, auto: true };
          if (!out2.has(pick.from)) out2.set(pick.from, new Set());
          out2.get(pick.from).add(n.key);
        }
      }
    }
  }

  // Liste des arêtes (une par paire source → cible), SANS toucher à M.edges : celui-ci porte les
  // éléments SVG et ne doit être remplacé que par renderGraph().
  function buildEdgeList() {
    const map = new Map();
    for (const [k, l] of Object.entries(M.doc.links)) {
      if (!l || l.none) continue;
      const [to, name] = splitLinkKey(k);
      if (!M.nodes.has(to) || !M.nodes.has(l.from)) continue;
      const pk = `${l.from}>${to}`;
      if (!map.has(pk)) map.set(pk, { from: l.from, to, links: [], el: null, hit: null });
      map.get(pk).links.push({ name, path: l.path, auto: !!l.auto });
    }
    return Array.from(map.values());
  }
  function computeEdges() { M.edges = buildEdgeList(); }

  function activeLink(toKey, name) {
    const l = M.doc.links[linkKey(toKey, name)];
    return l && !l.none && M.nodes.has(l.from) ? l : null;
  }

  // ── Persistance de la carte ───────────────────────────────────────
  let saveTimer = null;
  function saveDocSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveDoc, 400);
  }
  function saveDoc() {
    if (!M.doc || !M.specKey) return;
    for (const n of M.nodes.values()) {
      const d = M.doc.nodes[n.key] || (M.doc.nodes[n.key] = {});
      d.x = Math.round(n.x); d.y = Math.round(n.y);
    }
    M.doc.savedAt = new Date().toISOString();
    const all = readJson(LS_DOCS);
    all[M.specKey] = M.doc;
    writeJson(LS_DOCS, all);
  }

  function ensureDoc() {
    const stored = readJson(LS_DOCS)[M.specKey];
    const fresh = !stored || !stored.links;
    M.doc = fresh ? { version: 1, spec: M.specKey, nodes: {}, links: {} } : stored;
    M.doc.nodes = M.doc.nodes || {};
    deriveAuto();
    const layered = layeredPositions();
    for (const n of M.nodes.values()) {
      const d = M.doc.nodes[n.key];
      if (d && typeof d.x === 'number' && typeof d.y === 'number') { n.x = d.x; n.y = d.y; }
      else { const p = layered.get(n.key) || { x: 0, y: 0 }; n.x = p.x; n.y = p.y; }
    }
    if (fresh) saveDoc();
  }

  // ── Mise en page hiérarchique ─────────────────────────────────────
  function layeredPositions() {
    const edges = buildEdgeList();   // local : ne remplace pas M.edges (sinon les flèches perdent leur élément SVG)
    const keys = Array.from(M.nodes.keys()).sort();
    const linked = new Set();
    edges.forEach((e) => { linked.add(e.from); linked.add(e.to); });
    const level = new Map();
    const indeg = new Map(keys.map((k) => [k, 0]));
    const out = new Map();
    edges.forEach((e) => { indeg.set(e.to, indeg.get(e.to) + 1); if (!out.has(e.from)) out.set(e.from, []); out.get(e.from).push(e.to); });
    const queue = keys.filter((k) => linked.has(k) && indeg.get(k) === 0);
    queue.forEach((k) => level.set(k, 0));
    while (queue.length) {
      const k = queue.shift();
      for (const to of (out.get(k) || [])) {
        level.set(to, Math.max(level.get(to) || 0, level.get(k) + 1));
        indeg.set(to, indeg.get(to) - 1);
        if (indeg.get(to) === 0) queue.push(to);
      }
    }
    const byLevel = new Map();
    keys.filter((k) => linked.has(k)).forEach((k) => {
      const l = level.get(k) || 0;
      if (!byLevel.has(l)) byLevel.set(l, []);
      byLevel.get(l).push(k);
    });
    const pos = new Map();
    let maxY = 0;
    // Forme de la mise en page : on vise le même format que le cadre d'affichage (large et bas).
    // Hauteur max d'une colonne déduite de : nb de nœuds × (cellule h) ≈ aspect × (cellule w) × rows².
    const cellW = NODE_W + 50; const cellH = NODE_H + 24;
    const rect = $('amSvg') ? svgRect() : null;
    const aspect = rect && rect.width && rect.height ? Math.min(4, Math.max(1.2, rect.width / rect.height)) : 2.2;
    // Colonnes × lignes = N et (colonnes × cellW) / (lignes × cellH) = aspect  ⇒  lignes = √(N × cellW / (aspect × cellH))
    const MAX_PER_COL = Math.max(5, Math.round(Math.sqrt((keys.length * cellW) / (aspect * cellH))));
    let colX = 0;
    for (const l of Array.from(byLevel.keys()).sort((a, b) => a - b)) {
      const list = byLevel.get(l);
      list.sort((a, b) => M.nodes.get(a).tag.localeCompare(M.nodes.get(b).tag) || a.localeCompare(b));
      const nCols = Math.ceil(list.length / MAX_PER_COL);
      const perCol = Math.ceil(list.length / nCols);
      list.forEach((k, i) => {
        const col = Math.floor(i / perCol);
        const row = i % perCol;
        const inCol = Math.min(perCol, list.length - col * perCol);
        const y = (row - (inCol - 1) / 2) * cellH;
        pos.set(k, { x: (colX + col) * cellW, y: y + (col % 2 ? cellH / 2 : 0) });
        maxY = Math.max(maxY, y + NODE_H);
      });
      colX += nCols;
    }
    const linkedCols = Math.max(colX, 4);
    // Routes sans lien : grille sous le graphe, groupées par tag
    const isolated = keys.filter((k) => !linked.has(k))
      .sort((a, b) => M.nodes.get(a).tag.localeCompare(M.nodes.get(b).tag) || a.localeCompare(b));
    // Routes sans lien : grille de même largeur que le graphe, juste en dessous
    const baseY = maxY + cellH * 1.6;
    isolated.forEach((k, i) => {
      pos.set(k, { x: (i % linkedCols) * cellW, y: baseY + Math.floor(i / linkedCols) * cellH });
    });
    return pos;
  }

  function applyLayered() {
    const pos = layeredPositions();
    for (const n of M.nodes.values()) { const p = pos.get(n.key); if (p) { n.x = p.x; n.y = p.y; n.vx = 0; n.vy = 0; } }
    M.userMoved = false;
    updatePositions(); saveDocSoon(); fitView();
  }

  // ── Simulation de forces ──────────────────────────────────────────
  const REP = 60000; const SPRING = 0.03; const REST = 200; const GRAV = 0.01;
  const PAD_X = 24; const PAD_Y = 16;   // marge minimale entre deux nœuds

  function visibleNodes() { return Array.from(M.nodes.values()).filter((n) => !M.hiddenTags.has(n.tag)); }

  function simStep() {
    const a = M.alpha;
    const vis = visibleNodes();
    const idx = new Map(vis.map((n, i) => [n.key, i]));
    // Gravité verticale d'autant plus forte que le cadre est plus large que haut : le graphe prend
    // la forme du cadre (étendue ∝ 1/√gravité, donc ratio = √gy).
    const r = $('amSvg') ? svgRect() : null;
    const aspect = r && r.width && r.height ? Math.min(4, Math.max(1, r.width / r.height)) : 2;
    const gy = aspect * aspect;
    for (let i = 0; i < vis.length; i++) {
      const A = vis[i];
      for (let j = i + 1; j < vis.length; j++) {
        const B = vis[j];
        let dx = B.x - A.x; let dy = B.y - A.y;
        let d2 = dx * dx + dy * dy;
        if (d2 > 360000) continue;
        if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
        const d = Math.sqrt(d2);
        const f = (REP * a) / d2;
        const fx = (dx / d) * f; const fy = (dy / d) * f;
        A.vx -= fx; A.vy -= fy; B.vx += fx; B.vy += fy;
      }
    }
    for (const e of M.edges) {
      if (!idx.has(e.from) || !idx.has(e.to)) continue;
      const A = M.nodes.get(e.from); const B = M.nodes.get(e.to);
      const dx = B.x - A.x; const dy = B.y - A.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = (d - REST) * SPRING * a;
      const fx = (dx / d) * f; const fy = (dy / d) * f;
      A.vx += fx; A.vy += fy; B.vx -= fx; B.vy -= fy;
    }
    for (const n of vis) {
      n.vx -= n.x * GRAV * a; n.vy -= n.y * GRAV * gy * a;
      if (M.gesture && M.gesture.type === 'drag' && M.gesture.node === n) { n.vx = 0; n.vy = 0; continue; }
      n.vx *= 0.55; n.vy *= 0.55;
      n.x += n.vx; n.y += n.vy;
    }
    separateOverlaps(vis);
  }

  // Anti-chevauchement : deux rectangles qui se recouvrent sont écartés selon l'axe où le
  // recouvrement est le plus faible. Le nœud saisi à la souris ne bouge pas.
  function separateOverlaps(vis) {
    const held = M.gesture && M.gesture.type === 'drag' ? M.gesture.node : null;
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (let i = 0; i < vis.length; i++) {
        for (let j = i + 1; j < vis.length; j++) {
          const A = vis[i]; const B = vis[j];
          const dx = B.x - A.x; const dy = B.y - A.y;
          const ox = NODE_W + PAD_X - Math.abs(dx);
          const oy = NODE_H + PAD_Y - Math.abs(dy);
          if (ox <= 0 || oy <= 0) continue;
          moved = true;
          const shareA = held === A ? 0 : held === B ? 1 : 0.5;
          const shareB = 1 - shareA;
          if (oy < ox) {
            const dir = dy === 0 ? (i % 2 ? 1 : -1) : Math.sign(dy);
            A.y -= dir * oy * shareA; B.y += dir * oy * shareB;
          } else {
            const dir = dx === 0 ? (i % 2 ? 1 : -1) : Math.sign(dx);
            A.x -= dir * ox * shareA; B.x += dir * ox * shareB;
          }
        }
      }
      if (!moved) break;
    }
  }

  function loop() {
    M.raf = 0;
    if (!M.active) return;
    const dragging = M.gesture && M.gesture.type === 'drag';
    if (!M.simOn) return;   // physique coupée : le glisser-déposer déplace seulement le nœud saisi
    if (dragging) M.alpha = Math.max(M.alpha, 0.22);
    if (M.alpha < 0.012) {
      saveDocSoon();
      if (!M.userMoved) fitView();   // simulation posée : recadrer sur le graphe, sauf si l'utilisateur a déjà zoomé / déplacé
      return;
    }
    simStep();
    M.alpha *= 0.992;
    updatePositions();
    M.raf = requestAnimationFrame(loop);
  }
  function reheat(alpha) {
    M.alpha = Math.max(M.alpha, alpha);
    if (!M.raf && M.active) M.raf = requestAnimationFrame(loop);
  }

  // ── Rendu SVG ─────────────────────────────────────────────────────
  function injectStyle() {
    if ($('amStyle')) return;
    const st = document.createElement('style');
    st.id = 'amStyle';
    st.textContent = `
      #amRoot .am-canvas{background-color:#0b1220;background-image:radial-gradient(#1e293b 1px,transparent 1px);background-size:22px 22px}
      #amRoot svg{touch-action:none;user-select:none}
      #amRoot .am-node{cursor:grab}
      #amRoot .am-node:active{cursor:grabbing}
      #amRoot .am-box{fill:#1e293b;stroke:#475569;stroke-width:1.2;transition:stroke .15s}
      #amRoot .am-node:hover .am-box{stroke:#22d3ee}
      #amRoot .am-sel .am-box{stroke:#22d3ee;stroke-width:2.2;filter:drop-shadow(0 0 7px rgba(34,211,238,.55))}
      #amRoot .am-m{font:700 9px ui-monospace,monospace}
      #amRoot .am-p{font:11px ui-monospace,monospace;fill:#e2e8f0}
      #amRoot .am-node{transition:opacity .18s}
      #amRoot .am-dim{opacity:.16}
      #amRoot .am-off{opacity:.38}
      #amRoot .am-skip{opacity:.5}
      #amRoot .am-skip .am-box{stroke-dasharray:4 3;fill:#0f172a}
      #amRoot .am-port{fill:#0e7490;stroke:#67e8f9;stroke-width:1.2;opacity:0;cursor:crosshair;transition:opacity .15s}
      #amRoot .am-node:hover .am-port,#amRoot .am-sel .am-port{opacity:1}
      #amRoot .am-edge{fill:none;stroke:#64748b;stroke-width:1.4;opacity:.7;transition:opacity .18s}
      #amRoot .am-edge.hi{stroke:#22d3ee;stroke-width:2.1;opacity:1;stroke-dasharray:7 5;animation:amflow .9s linear infinite}
      #amRoot .am-edge.dim{opacity:.07}
      #amRoot .am-hit{fill:none;stroke:transparent;stroke-width:12;cursor:pointer}
      #amRoot .am-elabel{font:10px ui-monospace,monospace;fill:#a5f3fc;paint-order:stroke;stroke:#0b1220;stroke-width:3px}
      #amRoot .am-run .am-box{animation:ampulse 1s ease-in-out infinite}
      @keyframes amflow{to{stroke-dashoffset:-12}}
      @keyframes ampulse{0%,100%{stroke:#22d3ee}50%{stroke:#0e7490}}
    `;
    document.head.appendChild(st);
  }

  function svgEl(name, attrs) {
    const el = document.createElementNS(SVGNS, name);
    if (attrs) for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  }

  function buildShell() {
    if (M.built) return;
    injectStyle();
    const root = $('amRoot');
    root.innerHTML = `
      <div class="flex flex-wrap items-center gap-2 bg-slate-800/80 border border-slate-700/80 rounded-xl px-3 py-2 text-xs">
        <div class="relative">
          <i class="fa-solid fa-magnifying-glass absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 text-[10px] pointer-events-none"></i>
          <input id="amSearch" type="text" autocomplete="off" class="w-52 bg-slate-900/80 border border-slate-700 rounded-lg pl-7 pr-2 py-1.5 font-mono text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500 transition">
        </div>
        <div id="amLegend" class="flex items-center gap-1 min-w-0 flex-1 overflow-x-auto pb-1"></div>
        <div class="flex items-center gap-1 flex-shrink-0">
          <button type="button" id="amSimBtn" class="am-tb" data-am-act="sim"><i class="fa-solid fa-wind"></i></button>
          <button type="button" class="am-tb" data-am-act="layout"><i class="fa-solid fa-diagram-successor"></i> <span data-am-t="am.layout">Hiérarchie</span></button>
          <button type="button" class="am-tb" data-am-act="fit"><i class="fa-solid fa-expand"></i></button>
          <button type="button" class="am-tb" data-am-act="zoomout"><i class="fa-solid fa-minus"></i></button>
          <button type="button" class="am-tb" data-am-act="zoomin"><i class="fa-solid fa-plus"></i></button>
          <span class="w-px h-5 bg-slate-700 mx-1"></span>
          <button type="button" class="am-tb" data-am-act="auto"><i class="fa-solid fa-wand-magic-sparkles"></i> <span data-am-t="am.autoLinks">Liens auto</span></button>
          <select id="amFrom" class="bg-slate-900 border border-slate-700 text-slate-300 rounded-lg px-2 py-1.5 max-w-[10rem] focus:outline-none focus:border-cyan-500"></select>
          <button type="button" class="am-tb" data-am-act="export"><i class="fa-solid fa-file-export"></i></button>
          <button type="button" class="am-tb" data-am-act="import"><i class="fa-solid fa-file-import"></i></button>
          <input type="file" id="amImportInput" accept="application/json,.json" class="hidden">
        </div>
      </div>
      <div id="amNotice" class="hidden text-xs px-3 py-1.5 rounded-lg border border-cyan-800 bg-cyan-950/50 text-cyan-200"></div>
      <div class="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_25rem] gap-3 items-start">
        <div id="amCanvas" class="am-canvas relative border border-slate-700/80 rounded-xl overflow-hidden" style="height:30rem">
          <svg id="amSvg" width="100%" height="100%" class="block">
            <defs>
              <marker id="am-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#64748b"/></marker>
              <marker id="am-arr-hi" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#22d3ee"/></marker>
            </defs>
            <g id="amViewport"><g id="amEdges"></g><path id="amTmp" class="am-edge hi" style="display:none"/><g id="amNodes"></g></g>
          </svg>
          <div id="amOverlay" class="hidden absolute inset-0 flex items-center justify-center text-sm text-slate-300 bg-slate-950/60"></div>
          <div class="absolute left-3 bottom-3 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-400 bg-slate-900/80 border border-slate-700/70 rounded-lg px-2.5 py-1.5" id="amKey"></div>
        </div>
        <aside id="amAside" class="bg-slate-800/80 border border-slate-700/80 rounded-xl overflow-hidden flex flex-col">
          <div class="flex items-center border-b border-slate-700/80 bg-slate-900/50 text-xs flex-shrink-0">
            <button type="button" data-am-tab="node" class="am-tab flex-1 py-2"></button>
            <button type="button" data-am-tab="init" class="am-tab flex-1 py-2"></button>
            <button type="button" data-am-tab="run" class="am-tab flex-1 py-2"></button>
          </div>
          <div id="amPanel" class="overflow-y-auto flex-1 min-h-[16rem]"></div>
        </aside>
      </div>
      <div id="amDialog" class="hidden fixed inset-0 z-[70] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"></div>`;

    // Styles des boutons de barre (Tailwind via @apply impossible en CDN : classes ajoutées en JS)
    root.querySelectorAll('.am-tb').forEach((b) => {
      b.className = 'px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900/80 text-slate-300 hover:text-cyan-300 hover:border-cyan-600 transition whitespace-nowrap';
    });

    $('amSearch').addEventListener('input', (e) => { M.search = e.target.value.trim().toLowerCase(); applyStyles(); });
    $('amSearch').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const hit = visibleNodes().find((n) => nodeMatches(n));
      if (hit) { select(hit.key); centerOn(hit.key); }
    });
    root.addEventListener('click', onRootClick);
    root.addEventListener('change', onRootChange);
    root.addEventListener('input', onRootInput);
    $('amFrom').addEventListener('change', onCopyFrom);
    $('amImportInput').addEventListener('change', onImportFile);
    $('amRunBtn').addEventListener('click', runAll);

    const svg = $('amSvg');
    svg.addEventListener('pointerdown', onPointerDown);
    svg.addEventListener('wheel', onWheel, { passive: false });
    svg.addEventListener('dblclick', (e) => {
      const el = e.target.closest('.am-node');
      if (el) toggleEnabled(el.dataset.key);
    });
    svg.addEventListener('pointerover', (e) => { const el = e.target.closest('.am-node'); setHover(el ? el.dataset.key : null); });
    svg.addEventListener('pointerleave', () => setHover(null));
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('resize', () => { if (M.active) { sizeCanvas(); applyView(); } });
    // La console fixe change de hauteur (redimensionnement, repli) : on adapte le cadre.
    const consoleEl = $('apiConsole');
    if (consoleEl && typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { if (M.active) sizeCanvas(); }).observe(consoleEl);
    M.built = true;
  }

  function renderGraph() {
    const gN = $('amNodes'); const gE = $('amEdges');
    gN.innerHTML = ''; gE.innerHTML = '';
    computeEdges();
    for (const e of M.edges) {
      e.el = svgEl('path', { class: 'am-edge', 'marker-end': 'url(#am-arr)' });
      e.hit = svgEl('path', { class: 'am-hit' });
      e.hit.dataset.to = e.to;
      e.label = svgEl('text', { class: 'am-elabel', 'text-anchor': 'middle' });
      e.label.style.display = 'none';
      gE.append(e.hit, e.el, e.label);
    }
    for (const n of M.nodes.values()) {
      const g = svgEl('g', { class: 'am-node' });
      g.dataset.key = n.key;
      const name = lastSeg(n.path);
      const short = name.length > 19 ? name.slice(0, 18) + '…' : name;
      g.append(
        svgEl('rect', { class: 'am-box', x: -NODE_W / 2, y: -NODE_H / 2, width: NODE_W, height: NODE_H, rx: 9 }),
        svgEl('rect', { x: -NODE_W / 2, y: -NODE_H / 2, width: 5, height: NODE_H, rx: 2, fill: tagColor(n.tag) }),
        svgEl('text', { class: 'am-m', x: -NODE_W / 2 + 13, y: 3.5, fill: METHOD_FILL[n.method] || '#cbd5e1' }),
        svgEl('text', { class: 'am-p', x: -NODE_W / 2 + 13 + (n.method === 'DELETE' ? 42 : n.method.length > 3 ? 36 : 28), y: 4 }),
        svgEl('circle', { class: 'am-dot', cx: NODE_W / 2 - 14, cy: 0, r: 4.5, fill: STATUS_FILL.idle }),
        svgEl('circle', { class: 'am-port', cx: NODE_W / 2, cy: 0, r: 6 }),
        svgEl('title'),
      );
      g.querySelector('.am-m').textContent = n.method;
      g.querySelector('.am-p').textContent = short;
      g.querySelector('title').textContent = `${n.method} ${n.path}${n.summary ? '\n' + n.summary : ''}`;
      n.el = g;
      gN.appendChild(g);
    }
    updatePositions();
    applyStyles();
  }

  function clipToRect(cx, cy, tx, ty) {
    const dx = tx - cx; const dy = ty - cy;
    if (!dx && !dy) return [cx, cy];
    const s = Math.min((NODE_W / 2 + 4) / Math.abs(dx || 1e-9), (NODE_H / 2 + 4) / Math.abs(dy || 1e-9));
    return [cx + dx * s, cy + dy * s];
  }

  function edgePath(e) {
    const A = M.nodes.get(e.from); const B = M.nodes.get(e.to);
    const p1 = clipToRect(A.x, A.y, B.x, B.y);
    const p2 = clipToRect(B.x, B.y, A.x, A.y);
    const mx = (p1[0] + p2[0]) / 2; const my = (p1[1] + p2[1]) / 2;
    const dx = p2[0] - p1[0]; const dy = p2[1] - p1[1];
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const curv = Math.min(60, len * 0.16);
    const cx = mx - (dy / len) * curv; const cy = my + (dx / len) * curv;
    return { d: `M${p1[0].toFixed(1)},${p1[1].toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`, lx: (mx + cx) / 2, ly: (my + cy) / 2 };
  }

  function updatePositions() {
    for (const n of M.nodes.values()) if (n.el) n.el.setAttribute('transform', `translate(${n.x.toFixed(1)},${n.y.toFixed(1)})`);
    for (const e of M.edges) {
      if (!e.el) continue;
      const p = edgePath(e);
      e.el.setAttribute('d', p.d); e.hit.setAttribute('d', p.d);
      e.label.setAttribute('x', p.lx.toFixed(1)); e.label.setAttribute('y', (p.ly - 4).toFixed(1));
    }
  }

  function nodeMatches(n) {
    return !M.search || `${n.method} ${n.path} ${n.summary} ${n.tag}`.toLowerCase().includes(M.search);
  }

  function neighborsOf(key) {
    const s = new Set([key]);
    for (const e of M.edges) { if (e.from === key) s.add(e.to); if (e.to === key) s.add(e.from); }
    return s;
  }

  function applyStyles() {
    const focus = M.hover || M.sel;
    const nb = focus ? neighborsOf(focus) : null;
    for (const n of M.nodes.values()) {
      if (!n.el) continue;
      const hidden = M.hiddenTags.has(n.tag);
      n.el.style.display = hidden ? 'none' : '';
      const cls = ['am-node'];
      if (M.sel === n.key) cls.push('am-sel');
      if (!nodeEnabled(n.key)) cls.push('am-off');
      if (nodeSkipped(n)) cls.push('am-skip');
      if (n.status === 'running') cls.push('am-run');
      if ((nb && !nb.has(n.key)) || (M.search && !nodeMatches(n))) cls.push('am-dim');
      n.el.setAttribute('class', cls.join(' '));
      n.el.querySelector('.am-dot').setAttribute('fill', STATUS_FILL[n.status] || STATUS_FILL.idle);
    }
    for (const e of M.edges) {
      if (!e.el) continue;
      const hide = M.hiddenTags.has(M.nodes.get(e.from).tag) || M.hiddenTags.has(M.nodes.get(e.to).tag);
      e.el.style.display = hide ? 'none' : ''; e.hit.style.display = hide ? 'none' : '';
      const related = focus && (e.from === focus || e.to === focus);
      const running = M.nodes.get(e.from).status === 'running' || M.nodes.get(e.to).status === 'running';
      const hi = !!related || running;
      e.el.setAttribute('class', `am-edge${hi ? ' hi' : ''}${focus && !related && !running ? ' dim' : ''}`);
      e.el.setAttribute('marker-end', hi ? 'url(#am-arr-hi)' : 'url(#am-arr)');
      e.label.style.display = related && !hide ? '' : 'none';
      if (related) e.label.textContent = e.links.map((l) => l.name).join(', ');
    }
  }

  function setHover(key) {
    if (M.hover === key || (M.gesture && M.gesture.type !== 'pan')) return;
    M.hover = key;
    applyStyles();
  }

  // Hauteur du cadre : tout l'espace visible au-dessus de la console fixe, avec un minimum.
  function sizeCanvas() {
    const c = $('amCanvas');
    if (!c || !M.active) return;
    const top = c.getBoundingClientRect().top;
    // Bas de la zone visible = haut réel de la console fixe (mesuré, pas supposé : elle a des transitions).
    const consoleEl = $('apiConsole');
    const bottom = consoleEl && !consoleEl.classList.contains('hidden') ? consoleEl.getBoundingClientRect().top : window.innerHeight;
    const h = Math.max(380, Math.floor(bottom - top - 12));
    c.style.height = h + 'px';
    const aside = $('amAside');
    if (aside) aside.style.maxHeight = h + 'px';
    if (!M.userMoved) fitView();
  }

  // ── Vue (pan / zoom) ──────────────────────────────────────────────
  function applyView() {
    $('amViewport').setAttribute('transform', `translate(${M.view.x.toFixed(1)},${M.view.y.toFixed(1)}) scale(${M.view.k.toFixed(3)})`);
  }
  function svgRect() { return $('amSvg').getBoundingClientRect(); }
  function toWorld(cx, cy) {
    const r = svgRect();
    return [(cx - r.left - M.view.x) / M.view.k, (cy - r.top - M.view.y) / M.view.k];
  }
  function zoomAt(cx, cy, factor) {
    const r = svgRect();
    const k = Math.min(2.6, Math.max(0.18, M.view.k * factor));
    const px = cx - r.left; const py = cy - r.top;
    M.view.x = px - ((px - M.view.x) / M.view.k) * k;
    M.view.y = py - ((py - M.view.y) / M.view.k) * k;
    M.view.k = k;
    applyView();
  }
  function onWheel(e) {
    e.preventDefault();
    M.userMoved = true;
    zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.12 : 1 / 1.12);
  }
  function fitView() {
    const vis = visibleNodes();
    const r = svgRect();
    if (!vis.length || !r.width) { M.viewReady = false; return; }   // vue masquée : à refaire à l'affichage
    M.viewReady = true;
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    vis.forEach((n) => { x0 = Math.min(x0, n.x - NODE_W / 2); x1 = Math.max(x1, n.x + NODE_W / 2); y0 = Math.min(y0, n.y - NODE_H / 2); y1 = Math.max(y1, n.y + NODE_H / 2); });
    const pad = 50;
    const k = Math.min(1.4, Math.max(0.18, Math.min((r.width - pad * 2) / (x1 - x0), (r.height - pad * 2) / (y1 - y0))));
    M.view.k = k;
    M.view.x = r.width / 2 - ((x0 + x1) / 2) * k;
    M.view.y = r.height / 2 - ((y0 + y1) / 2) * k;
    applyView();
  }
  function centerOn(key) {
    const n = M.nodes.get(key); const r = svgRect();
    if (!n || !r.width) return;
    M.view.x = r.width / 2 - n.x * M.view.k;
    M.view.y = r.height / 2 - n.y * M.view.k;
    applyView();
  }

  // ── Gestes (déplacer un nœud, panoramique, tracer un lien) ────────
  function onPointerDown(e) {
    if (e.button !== 0) return;
    const nodeEl = e.target.closest('.am-node');
    const edgeHit = e.target.closest('.am-hit');
    if (nodeEl) {
      const key = nodeEl.dataset.key;
      if (e.target.closest('.am-port')) {
        M.gesture = { type: 'link', from: key, x: e.clientX, y: e.clientY };
        const tmp = $('amTmp'); tmp.style.display = '';
      } else {
        const n = M.nodes.get(key);
        const [wx, wy] = toWorld(e.clientX, e.clientY);
        M.gesture = { type: 'drag', node: n, dx: n.x - wx, dy: n.y - wy, sx: e.clientX, sy: e.clientY, moved: false };
        reheat(0.25);
      }
      e.preventDefault();
      return;
    }
    if (edgeHit) { select(edgeHit.dataset.to); return; }
    M.gesture = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: M.view.x, vy: M.view.y, moved: false };
  }

  function onPointerMove(e) {
    const g = M.gesture;
    if (!g) return;
    if (g.type === 'pan') {
      if (Math.abs(e.clientX - g.sx) + Math.abs(e.clientY - g.sy) > 3) { g.moved = true; M.userMoved = true; }
      M.view.x = g.vx + (e.clientX - g.sx); M.view.y = g.vy + (e.clientY - g.sy);
      applyView();
    } else if (g.type === 'drag') {
      if (Math.abs(e.clientX - g.sx) + Math.abs(e.clientY - g.sy) > 4) g.moved = true;
      const [wx, wy] = toWorld(e.clientX, e.clientY);
      g.node.x = wx + g.dx; g.node.y = wy + g.dy;
      updatePositions();
      if (!M.raf) reheat(0.22);
    } else if (g.type === 'link') {
      const A = M.nodes.get(g.from);
      const [wx, wy] = toWorld(e.clientX, e.clientY);
      $('amTmp').setAttribute('d', `M${A.x + NODE_W / 2},${A.y} L${wx},${wy}`);
    }
  }

  function onPointerUp(e) {
    const g = M.gesture;
    if (!g) return;
    M.gesture = null;
    if (g.type === 'drag') {
      if (!g.moved) select(g.node.key);
      saveDocSoon();
    } else if (g.type === 'pan') {
      if (!g.moved) select(null);
    } else if (g.type === 'link') {
      $('amTmp').style.display = 'none';
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const el = under && under.closest ? under.closest('.am-node') : null;
      if (el && el.dataset.key !== g.from) openLinkDialog(g.from, el.dataset.key);
    }
  }

  // ── Sélection ─────────────────────────────────────────────────────
  function select(key) {
    M.sel = key && M.nodes.has(key) ? key : null;
    if (M.sel) M.tab = 'node';
    applyStyles();
    renderPanel();
  }

  function toggleEnabled(key) {
    const d = M.doc.nodes[key] || (M.doc.nodes[key] = {});
    d.enabled = d.enabled === false;   // bascule
    saveDocSoon(); applyStyles(); renderPanel(); updateRunBtn();
  }

  // ── Légende / barre d'outils ──────────────────────────────────────
  function renderLegend() {
    const el = $('amLegend');
    if (!el) return;
    const counts = new Map();
    for (const n of M.nodes.values()) counts.set(n.tag, (counts.get(n.tag) || 0) + 1);
    el.innerHTML = Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([tag, c]) => {
      const off = M.hiddenTags.has(tag);
      return `<button type="button" data-am-tag="${esc(tag)}" class="flex-shrink-0 whitespace-nowrap flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] transition ${off ? 'border-slate-700 text-slate-600 line-through' : 'border-slate-600 text-slate-300 hover:border-cyan-600'}">
        <span class="w-2 h-2 rounded-full" style="background:${tagColor(tag)};${off ? 'opacity:.3' : ''}"></span>${esc(tag)} <span class="text-slate-500">${c}</span></button>`;
    }).join('');
    const key = $('amKey');
    if (key) {
      key.innerHTML = ['ok', 'warn', 'fail', 'blocked', 'skipped'].map((s) => `<span class="flex items-center gap-1"><span class="w-2 h-2 rounded-full" style="background:${STATUS_FILL[s]}"></span>${esc(T(...STATUS_LABEL[s]))}</span>`).join('')
        + `<span class="text-slate-500">${esc(T('am.keyHelp', 'Glisser = déplacer · molette = zoom · point droit = créer un lien · double-clic = activer/désactiver'))}</span>`;
    }
    const sim = $('amSimBtn');
    if (sim) {
      sim.title = T('am.simTip', 'Animation fluide des nœuds (physique)');
      sim.classList.toggle('text-cyan-300', M.simOn);
      sim.classList.toggle('border-cyan-600', M.simOn);
    }
    document.querySelectorAll('#amRoot [data-am-t]').forEach((s) => { s.textContent = T(s.dataset.amT, s.textContent); });
    const search = $('amSearch');
    if (search) search.placeholder = T('am.search', 'Rechercher une route…');
    const tabs = { node: T('am.tabNode', 'Route'), init: T('am.tabInit', 'Données initiales'), run: T('am.tabRun', 'Exécution') };
    document.querySelectorAll('#amRoot [data-am-tab]').forEach((b) => {
      const k = b.dataset.amTab;
      const missing = k === 'init' ? missingInitials().length : 0;
      b.innerHTML = `${esc(tabs[k])}${missing ? ` <span class="ml-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-600 text-slate-900">${missing}</span>` : ''}`;
      b.className = `am-tab flex-1 py-2 border-b-2 transition ${M.tab === k ? 'border-cyan-500 text-cyan-300 font-semibold' : 'border-transparent text-slate-400 hover:text-slate-200'}`;
    });
    renderFromSelect();
  }

  function renderFromSelect() {
    const sel = $('amFrom');
    if (!sel) return;
    const keys = Object.keys(readJson(LS_DOCS)).filter((k) => k !== M.specKey);
    sel.innerHTML = `<option value="">${esc(T('am.copyFrom', 'Reprendre une autre version…'))}</option>` + keys.map((k) => `<option value="${esc(k)}">${esc(k)}</option>`).join('');
    sel.classList.toggle('hidden', !keys.length);
  }

  function showNotice(msg, bad) {
    const el = $('amNotice');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('hidden', !msg);
    el.className = `text-xs px-3 py-1.5 rounded-lg border ${bad ? 'border-rose-800 bg-rose-950/50 text-rose-200' : 'border-cyan-800 bg-cyan-950/50 text-cyan-200'}${msg ? '' : ' hidden'}`;
  }

  // ── Données initiales ─────────────────────────────────────────────
  // Entrées obligatoires, sans valeur par défaut ni lien, des routes qui seront appelées.
  function computeNeeds() {
    const needs = new Map();
    for (const n of M.nodes.values()) {
      if (!nodeEnabled(n.key) || nodeSkipped(n)) continue;
      for (const inp of n.inputs) {
        if (!needsValue(inp) || activeLink(n.key, inp.name)) continue;
        if (!needs.has(inp.name)) needs.set(inp.name, { name: inp.name, routes: [], kind: inp.kind });
        needs.get(inp.name).routes.push(n.key);
      }
    }
    return needs;
  }
  function missingInitials() {
    return Array.from(computeNeeds().values()).filter((x) => initialValue(x.name) === '');
  }

  // ── Panneaux latéraux ─────────────────────────────────────────────
  function renderPanel() {
    const el = $('amPanel');
    if (!el) return;
    if (M.tab === 'init') el.innerHTML = initPanelHtml();
    else if (M.tab === 'run') el.innerHTML = runPanelHtml();
    else el.innerHTML = nodePanelHtml();
    renderLegend();
  }

  const chip = (txt, cls) => `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded border ${cls}">${txt}</span>`;

  function nodePanelHtml() {
    const n = M.sel ? M.nodes.get(M.sel) : null;
    if (!n) {
      const links = Object.values(M.doc.links).filter((l) => l && !l.none).length;
      return `<div class="p-4 text-xs text-slate-400 space-y-3">
        <p>${esc(T('am.hint', 'Cliquez sur une route pour voir ses entrées et choisir la source de chaque paramètre.'))}</p>
        <div class="grid grid-cols-3 gap-2 text-center">
          <div class="bg-slate-900/60 rounded-lg p-2"><div class="text-lg font-bold text-slate-200">${M.nodes.size}</div><div class="text-[10px]">${esc(T('am.statRoutes', 'routes'))}</div></div>
          <div class="bg-slate-900/60 rounded-lg p-2"><div class="text-lg font-bold text-cyan-300">${links}</div><div class="text-[10px]">${esc(T('am.statLinks', 'liens'))}</div></div>
          <div class="bg-slate-900/60 rounded-lg p-2"><div class="text-lg font-bold text-amber-300">${missingInitials().length}</div><div class="text-[10px]">${esc(T('am.statMissing', 'données à saisir'))}</div></div>
        </div></div>`;
    }
    const enabled = nodeEnabled(n.key);
    const mc = { AUTO: 'text-violet-300 bg-violet-950/60 border-violet-700', GET: 'text-emerald-400 bg-emerald-950/60 border-emerald-800', POST: 'text-sky-400 bg-sky-950/60 border-sky-800', PUT: 'text-amber-400 bg-amber-950/60 border-amber-800', DELETE: 'text-rose-400 bg-rose-950/60 border-rose-800', PATCH: 'text-purple-400 bg-purple-950/60 border-purple-800' }[n.method] || 'text-slate-300 bg-slate-800 border-slate-700';

    const inputsHtml = n.virtual
      ? `<div class="px-4 py-3 text-xs text-violet-200 space-y-1.5"><p>${esc(T('am.discInfo', "Étape automatique : parcourt les familles et leurs offres (findParentFamilies, readParentFamily, findOfferCodesByFamily, findFirstAvailableDate, findCalendarDays, findPerformanceByDay, findProductCodes) jusqu'à trouver une offre horodatée."))}</p>
          <p class="text-slate-400">${esc(T('am.discInfo2', "Si une valeur initiale « familyCode » est saisie, seule cette famille est explorée. Ses champs alimentent les routes de calendrier (offerCode, performanceCode, date, dateFrom, dateTo, productCode…)."))}</p></div>${typoPickerHtml()}`
      : n.inputs.length ? n.inputs.map((inp) => inputRowHtml(n, inp)).join('')
        : `<div class="px-4 py-3 text-xs text-slate-500 italic">${esc(T('pm.noParams', "Cette route n'a aucun paramètre."))}</div>`;

    const outgoing = M.edges.filter((e) => e.from === n.key).flatMap((e) => e.links.map((l) => ({ to: e.to, name: l.name, path: l.path })));
    const outHtml = outgoing.length ? outgoing.map((o) => `<div class="flex items-center gap-1.5 px-4 py-1 text-[11px] font-mono">
        <button type="button" data-am-goto="${esc(o.to)}" class="text-cyan-300 hover:underline truncate">${esc(shortName(o.to))}</button>
        <span class="text-slate-500 truncate">${esc(o.name)} ← ${esc(o.path)}</span></div>`).join('')
      : `<div class="px-4 py-2 text-[11px] text-slate-500 italic">${esc(T('am.noOutLinks', "Aucune route n'utilise cette réponse."))}</div>`;

    const fields = n.outputs.length
      ? `<details class="px-4 py-2 border-t border-slate-700/60"><summary class="text-[11px] text-slate-400 cursor-pointer">${esc(T('am.outputs', 'Champs de la réponse'))} (${n.outputs.length})</summary>
          <div class="mt-1 max-h-40 overflow-auto font-mono text-[10px] text-slate-400 space-y-0.5">${n.outputs.map((o) => `<div>${esc(o.path)} <span class="text-slate-600">${esc(o.type)}</span></div>`).join('')}</div></details>` : '';

    return `<div>
      <div class="px-4 py-3 border-b border-slate-700/60 space-y-2">
        <div class="flex items-center gap-2 flex-wrap">${chip(esc(n.method), mc)}
          <span class="font-mono text-xs text-slate-100 break-all">${esc(n.path)}</span></div>
        ${n.summary ? `<div class="text-[11px] text-slate-400">${esc(n.summary)}</div>` : ''}
        <div class="flex items-center gap-2 flex-wrap">
          <span class="text-[10px] px-2 py-0.5 rounded-full border border-slate-600 text-slate-300"><span class="inline-block w-2 h-2 rounded-full mr-1" style="background:${tagColor(n.tag)}"></span>${esc(n.tag)}</span>
          ${n.mutating ? chip(`<i class="fa-solid fa-lock mr-1"></i>${esc(T('am.write', 'écriture'))}`, 'text-rose-300 bg-rose-950/50 border-rose-800') : ''}
          ${nodeSkipped(n) ? `<span class="text-[10px] text-rose-300">${esc(T('am.writeSkipped', 'non appelée hors développement'))}</span>` : ''}
        </div>
        <label class="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
          <input type="checkbox" data-am-enable class="accent-cyan-500 h-3.5 w-3.5" ${enabled ? 'checked' : ''}> ${esc(T('am.enabled', 'Inclure dans le test'))}</label>
      </div>
      <div class="px-4 py-1.5 bg-slate-900/50 text-[10px] uppercase tracking-wide text-slate-500 font-semibold border-b border-slate-700/60">${esc(T('am.inputs', 'Entrées'))}</div>
      ${inputsHtml}
      <div class="px-4 py-1.5 bg-slate-900/50 text-[10px] uppercase tracking-wide text-slate-500 font-semibold border-y border-slate-700/60 flex items-center">
        <span>${esc(T('am.feeds', 'Alimente'))}</span>
        <button type="button" data-am-newlink="${esc(n.key)}" class="ml-auto normal-case tracking-normal text-[10px] px-2 py-0.5 rounded border border-slate-600 text-slate-300 hover:text-cyan-300 hover:border-cyan-600"><i class="fa-solid fa-plus mr-1"></i>${esc(T('am.newLink', 'Nouveau lien'))}</button></div>
      ${outHtml}${fields}${lastCallHtml(n)}</div>`;
  }

  function inputRowHtml(n, inp) {
    const link = activeLink(n.key, inp.name);
    const cands = candidates(n, inp).slice(0, 14);
    const cur = link ? `${link.from}||${link.path}` : '';
    const opts = cands.map((c) => ({ v: `${c.from}||${c.path}`, label: `${shortName(c.from)} · ${c.path}` }));
    if (link && !opts.some((o) => o.v === cur)) opts.unshift({ v: cur, label: `${shortName(link.from)} · ${link.path}` });
    const badge = { path: 'bg-violet-950/80 border-violet-700 text-violet-300', query: 'bg-sky-950/80 border-sky-700 text-sky-300', body: 'bg-amber-950/80 border-amber-700 text-amber-300' }[inp.kind];
    const need = needsValue(inp);
    const iv = initials()[inp.name] ?? '';
    const state = link ? chip(esc(link.auto ? T('am.auto', 'auto') : T('am.manual', 'manuel')), link.auto ? 'text-cyan-300 bg-cyan-950/50 border-cyan-800' : 'text-indigo-300 bg-indigo-950/50 border-indigo-800')
      : need ? chip(esc(T('am.initial', 'initiale')), 'text-amber-300 bg-amber-950/50 border-amber-800')
        : inp.def !== '' ? chip(esc(T('am.default', 'défaut')), 'text-slate-400 bg-slate-800 border-slate-600') : chip(esc(T('am.optional', 'optionnel')), 'text-slate-500 bg-slate-800 border-slate-700');
    return `<div class="px-4 py-2 border-b border-slate-800/70 space-y-1.5" data-am-input="${esc(inp.name)}">
      <div class="flex items-center gap-1.5 min-w-0" ${inp.desc ? `title="${esc(inp.desc)}"` : ''}>
        <span class="text-[9px] font-bold px-1.5 py-0.5 rounded border flex-shrink-0 ${badge}">${inp.kind === 'body' ? '{{ }}' : inp.kind}</span>
        <span class="font-mono text-xs font-semibold text-slate-200 truncate">${esc(inp.name)}${need ? '<span class="text-rose-400"> *</span>' : ''}</span>
        <span class="ml-auto flex-shrink-0">${state}</span></div>
      <select data-am-src="${esc(inp.name)}" class="w-full text-[11px] font-mono bg-slate-900 border border-slate-700 rounded-md px-2 py-1 text-slate-200 focus:outline-none focus:border-cyan-500">
        <option value="">${esc(T('am.srcNone', '— valeur initiale / aucune —'))}</option>
        ${opts.map((o) => `<option value="${esc(o.v)}" ${o.v === cur ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
        <option value="__other">${esc(T('am.srcOther', 'Autre source…'))}</option>
      </select>
      ${link ? '' : `<input type="text" data-am-init="${esc(inp.name)}" value="${esc(iv)}" placeholder="${esc(inp.def || T('am.initPh', 'valeur initiale'))}" autocomplete="off"
        class="w-full text-[11px] font-mono bg-slate-900 border ${need && !iv && inp.def === '' && inp.name !== 'locale' ? 'border-amber-600' : 'border-slate-700'} rounded-md px-2 py-1 text-slate-100 placeholder-slate-600 focus:outline-none focus:border-cyan-500">`}
    </div>`;
  }

  function lastCallHtml(n) {
    const l = n.last;
    if (!l) return '';
    const [lk, lf] = STATUS_LABEL[n.status] || STATUS_LABEL.idle;
    let body = '';
    if (l.data) {
      const note = l.data.fallback ? `<div class="px-4 pt-2 text-[11px] text-amber-300">${esc(T('am.discFallback', "Aucune offre horodatée trouvée : repli sur une offre datée."))}</div>` : '';
      body = note + `<pre class="p-3 font-mono text-[10px] text-sky-300 overflow-auto max-h-64 whitespace-pre-wrap break-all">${esc(JSON.stringify(l.data, null, 2))}</pre>`;
    } else if (l.reason) body = `<div class="px-4 py-2 text-xs text-slate-300">${esc(l.reason)}</div>`;
    else if (l.error) body = `<div class="px-4 py-2 text-xs text-rose-300 break-words">${esc(l.error)}</div>`;
    else if (l.result) {
      const r = l.result;
      const view = M.lastView;
      let content;
      if (view === 'issues') {
        const items = [[r.errors, 'text-rose-300'], [r.warnings, 'text-amber-300'], [r.nullables, 'text-cyan-300'], [r.undocumented, 'text-violet-300'], [r.notImplemented, 'text-slate-400']]
          .map(([a, c]) => (a || []).map((m) => `<li class="${c}">${esc(m)}</li>`).join('')).join('');
        content = items ? `<ul class="p-3 space-y-1 text-[11px] font-mono break-words list-none">${items}</ul>` : `<div class="p-3 text-xs text-emerald-400 italic">${esc(T('pm.noIssues', 'Aucun écart détecté.'))}</div>`;
      } else {
        let txt;
        try { txt = r.responseBody === undefined ? '' : JSON.stringify(r.responseBody, null, 2); } catch { txt = String(r.responseBody); }
        content = `<pre class="p-3 font-mono text-[10px] text-sky-300 overflow-auto max-h-64 whitespace-pre-wrap break-all">${esc(txt || T('pm.emptyBody', '// Corps vide'))}</pre>`;
      }
      body = `<div class="px-4 py-1.5 text-[10px] font-mono text-slate-500 truncate" title="${esc(r.requestUrl || '')}">${esc(r.requestUrl || '')}</div>
        <div class="flex items-center gap-4 px-4 border-b border-slate-700/60 text-xs">
          <button type="button" data-am-lview="body" class="py-1.5 border-b-2 ${view === 'body' ? 'border-cyan-500 text-cyan-300' : 'border-transparent text-slate-400'}">${esc(T('pm.rBody', 'Réponse'))}</button>
          <button type="button" data-am-lview="issues" class="py-1.5 border-b-2 ${view === 'issues' ? 'border-cyan-500 text-cyan-300' : 'border-transparent text-slate-400'}">${esc(T('pm.rIssues', 'Écarts'))}</button></div>${content}`;
    }
    if (l.variants && l.variants.length) {
      const stLabel = { ok: ['OK', 'text-emerald-400'], warn: [T('am.st.warn', 'Avertissements'), 'text-amber-400'], fail: [T('am.st.fail', 'Échec'), 'text-rose-400'],
        notfound: [T('am.typo.notFound', 'non trouvée en amont'), 'text-slate-500'], disabled: [T('am.typo.soon', 'bientôt disponible'), 'text-slate-500'],
        main: [T('am.typo.main', "couverte par l'appel principal"), 'text-slate-400'] };
      body += `<div class="border-t border-slate-700/60"><div class="px-4 py-1.5 bg-slate-900/50 text-[10px] uppercase tracking-wide text-slate-500 font-semibold">${esc(T('am.typo.tested', 'Typologies testées'))}</div>` +
        l.variants.map((v) => { const [txt, cls] = stLabel[v.state] || [v.state, 'text-slate-400'];
          return `<div class="px-4 py-1 text-[11px] flex items-center gap-2" ${v.error ? `title="${esc(v.error)}"` : ''}><span class="text-slate-300">${esc(typoLabel(v.id))}</span><span class="ml-auto ${cls}">${esc(txt)}${v.httpCode ? ` · HTTP ${v.httpCode}` : ''}</span></div>`; }).join('') + '</div>';
    }
    return `<div class="border-t border-slate-700/60">
      <div class="flex items-center gap-2 px-4 py-2 bg-slate-900/50 text-xs">
        <span class="w-2.5 h-2.5 rounded-full" style="background:${STATUS_FILL[n.status]}"></span>
        <span class="font-semibold text-slate-200">${esc(T(lk, lf))}</span>
        ${l.httpCode ? `<span class="font-mono text-slate-400">HTTP ${l.httpCode}</span>` : ''}
        ${l.duration !== undefined ? `<span class="font-mono text-slate-500 ml-auto">${l.duration} ms</span>` : ''}</div>${body}</div>`;
  }

  // Choix de la typologie de produit utilisée pour le test (propre à la cible, mémorisé avec ses données initiales).
  function typoPickerHtml() {
    if (!targetUrl()) return '';
    const cur = selectedTypo();
    return `<div class="px-4 py-2.5 border-b border-slate-700/60 space-y-1.5">
      <label class="block text-[10px] uppercase tracking-wide text-slate-500 font-semibold">${esc(T('am.typo.title', 'Typologie de produit testée'))}</label>
      <select data-am-typo class="w-full text-[11px] bg-slate-900 border border-slate-700 rounded-md px-2 py-1 text-slate-200 focus:outline-none focus:border-cyan-500">
        ${TYPOS.map((t) => `<option value="${t.id}" ${t.id === cur ? 'selected' : ''} ${t.disabled ? 'disabled' : ''}>${esc(typoLabel(t.id))}</option>`).join('')}
      </select>
      <p class="text-[10px] text-slate-500">${esc(T('am.typo.hint', "Détermine l'offre, la séance et la date transmises aux routes de calendrier. findProductCodes est en plus testée avec chaque typologie trouvée."))}</p></div>`;
  }

  function initPanelHtml() {
    const needs = Array.from(computeNeeds().values()).sort((a, b) => {
      const ma = initialValue(a.name) === ''; const mb = initialValue(b.name) === '';
      if (ma !== mb) return ma ? -1 : 1;   // manquantes d'abord
      return a.name.localeCompare(b.name);
    });
    const head = typoPickerHtml() + `<div class="px-4 py-2.5 text-[11px] text-slate-400 border-b border-slate-700/60">${esc(T('am.initIntro', "Valeurs qu'aucune route ne peut fournir (ou dont le lien est retiré). À saisir avant le lancement ; elles sont propres à la cible choisie."))}</div>`;
    if (!targetUrl()) return head + `<div class="p-4 text-xs text-amber-300">${esc(T('am.needTarget', 'Choisissez une cible pour saisir ses valeurs initiales.'))}</div>`;
    if (!needs.length) return head + `<div class="p-4 text-xs text-emerald-400 italic"><i class="fa-solid fa-check mr-1"></i>${esc(T('am.noNeeds', 'Aucune donnée initiale nécessaire.'))}</div>`;

    // Filtre : toutes / introuvables via une autre route / obtenables via une autre route
    const findable = (x) => producersOf(x.name).length > 0;
    const nFind = needs.filter(findable).length;
    const counts = { all: needs.length, unfindable: needs.length - nFind, findable: nFind };
    const labels = { all: T('am.fAll', 'Toutes'), unfindable: T('am.fUnfindable', 'Introuvables via API'), findable: T('am.fFindable', 'Obtenables via API') };
    const bar = `<div class="flex flex-wrap gap-1 px-4 py-2 border-b border-slate-700/60">${['all', 'unfindable', 'findable'].map((f) =>
      `<button type="button" data-am-ifilter="${f}" class="text-[10px] px-2 py-1 rounded-full border transition ${M.initFilter === f ? 'bg-cyan-600 border-cyan-500 text-slate-900 font-semibold' : 'border-slate-600 text-slate-300 hover:border-cyan-600'}">${esc(labels[f])} (${counts[f]})</button>`).join('')}</div>`;
    const shown = needs.filter((x) => M.initFilter === 'all' || (M.initFilter === 'unfindable' ? !findable(x) : findable(x)));
    if (!shown.length) return head + bar + `<div class="p-4 text-xs text-slate-500 italic">${esc(T('am.fNone', 'Aucune donnée dans ce filtre.'))}</div>`;
    return head + bar + shown.map((x) => {
      const val = initials()[x.name] ?? '';
      const producers = producersOf(x.name);
      const where = producers.length
        ? `<span class="text-slate-500">${esc(T('am.obtainable', 'obtenable via'))} ${esc(shortName(producers[0].from))}${producers.length > 1 ? ` +${producers.length - 1}` : ''}</span>`
        : `<span class="text-rose-300"><i class="fa-solid fa-triangle-exclamation mr-1"></i>${esc(T('am.notFindable', 'introuvable via une route'))}</span>`;
      const missing = initialValue(x.name) === '';
      return `<div class="px-4 py-2.5 border-b border-slate-800/70 space-y-1.5">
        <div class="flex items-center gap-2"><span class="font-mono text-xs font-semibold text-slate-200">${esc(x.name)}</span>
          ${missing ? chip(esc(T('am.missing', 'manquante')), 'text-amber-300 bg-amber-950/50 border-amber-800') : chip('OK', 'text-emerald-300 bg-emerald-950/50 border-emerald-800')}
          <span class="ml-auto text-[10px]">${where}</span></div>
        <input type="text" data-am-init="${esc(x.name)}" value="${esc(val)}" placeholder="${esc(T('am.initPh', 'valeur initiale'))}" autocomplete="off"
          class="w-full text-[11px] font-mono bg-slate-900 border ${missing ? 'border-amber-600' : 'border-slate-700'} rounded-md px-2 py-1 text-slate-100 placeholder-slate-600 focus:outline-none focus:border-cyan-500">
        <div class="flex flex-wrap gap-1">${x.routes.map((k) => `<button type="button" data-am-goto="${esc(k)}" class="text-[10px] font-mono px-1.5 py-0.5 rounded border border-slate-700 text-slate-400 hover:text-cyan-300 hover:border-cyan-700">${esc(shortName(k))}</button>`).join('')}</div>
      </div>`;
    }).join('');
  }

  function runPanelHtml() {
    const nodes = Array.from(M.nodes.values());
    const count = (s) => nodes.filter((n) => n.status === s).length;
    const summary = ['ok', 'warn', 'fail', 'blocked', 'skipped'].map((s) => `<div class="bg-slate-900/60 rounded-lg p-2 text-center"><div class="text-base font-bold" style="color:${STATUS_FILL[s]}">${count(s)}</div><div class="text-[9px] text-slate-400">${esc(T(...STATUS_LABEL[s]))}</div></div>`).join('');
    const ran = nodes.filter((n) => n.last);
    const rows = ran.length ? ran.map((n) => `<button type="button" data-am-goto="${esc(n.key)}" class="w-full text-left flex items-center gap-2 px-4 py-1.5 border-b border-slate-800/70 hover:bg-slate-800/60 text-[11px]">
        <span class="w-2 h-2 rounded-full flex-shrink-0" style="background:${STATUS_FILL[n.status]}"></span>
        <span class="font-mono text-slate-200 truncate">${esc(shortName(n.key))}</span>
        <span class="ml-auto font-mono text-slate-500 flex-shrink-0">${n.last.httpCode || ''}</span></button>`).join('')
      : `<div class="p-4 text-xs text-slate-500 italic">${esc(T('am.noRun', 'Aucune exécution. Lancez le test complet depuis le header.'))}</div>`;
    return `<div class="grid grid-cols-5 gap-1.5 p-3 border-b border-slate-700/60">${summary}</div>${rows}`;
  }

  // ── Événements du panneau / de la barre ───────────────────────────
  function onRootClick(e) {
    const tabBtn = e.target.closest('[data-am-tab]');
    if (tabBtn) { M.tab = tabBtn.dataset.amTab; renderPanel(); return; }
    const tagBtn = e.target.closest('[data-am-tag]');
    if (tagBtn) {
      const t = tagBtn.dataset.amTag;
      if (M.hiddenTags.has(t)) M.hiddenTags.delete(t); else M.hiddenTags.add(t);
      applyStyles(); renderLegend(); reheat(0.2); return;
    }
    const go = e.target.closest('[data-am-goto]');
    if (go) { select(go.dataset.amGoto); centerOn(go.dataset.amGoto); return; }
    const iflt = e.target.closest('[data-am-ifilter]');
    if (iflt) { M.initFilter = iflt.dataset.amIfilter; renderPanel(); return; }
    const lv = e.target.closest('[data-am-lview]');
    if (lv) { M.lastView = lv.dataset.amLview; renderPanel(); return; }
    const nl = e.target.closest('[data-am-newlink]');
    if (nl) { openLinkDialog(nl.dataset.amNewlink, null); return; }
    const act = e.target.closest('[data-am-act]');
    if (act) onAction(act.dataset.amAct);
  }

  function onAction(act) {
    const r = svgRect();
    if (act === 'sim') { M.simOn = !M.simOn; if (M.simOn) reheat(0.3); renderLegend(); }
    else if (act === 'layout') applyLayered();
    else if (act === 'fit') { M.userMoved = false; fitView(); }
    else if (act === 'zoomin') { M.userMoved = true; zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.25); }
    else if (act === 'zoomout') { M.userMoved = true; zoomAt(r.left + r.width / 2, r.top + r.height / 2, 0.8); }
    else if (act === 'auto') {
      deriveAuto(); onLinksChanged();
      showNotice(T('am.autoDone', 'Liens automatiques recalculés (vos choix manuels sont conservés).'));
    }
    else if (act === 'export') exportDoc();
    else if (act === 'import') $('amImportInput').click();
  }

  function onRootChange(e) {
    const src = e.target.closest('[data-am-src]');
    if (src && M.sel) {
      const n = M.nodes.get(M.sel);
      const name = src.dataset.amSrc;
      const k = linkKey(n.key, name);
      if (src.value === '__other') { openLinkDialog(null, n.key, name); renderPanel(); return; }
      if (src.value === '') { M.doc.links[k] = { none: true }; onLinksChanged(); return; }
      const [from, path] = src.value.split('||');
      if (wouldCycle(outAdjacency(), from, n.key)) {
        showNotice(T('am.cycle', 'Lien refusé : il créerait une boucle de dépendances.'), true);
        renderPanel(); return;
      }
      M.doc.links[k] = { from, path, auto: false };
      onLinksChanged();
      return;
    }
    const ty = e.target.closest('[data-am-typo]');
    if (ty) { setInitial('_typology', ty.value === 'auto' ? '' : ty.value); renderPanel(); return; }
    if (e.target.matches('[data-am-enable]') && M.sel) toggleEnabled(M.sel);
  }

  function onRootInput(e) {
    const ini = e.target.closest('[data-am-init]');
    if (!ini) return;
    setInitial(ini.dataset.amInit, ini.value.trim());
    // Mise à jour légère : pas de re-rendu (le champ garde le focus), seulement les compteurs.
    renderLegend(); updateRunBtn();
    ini.classList.toggle('border-amber-600', ini.value.trim() === '' && M.tab === 'init');
  }

  function onLinksChanged() {
    saveDocSoon();
    renderGraph();
    renderPanel();
    updateRunBtn();
    reheat(0.25);
  }

  // ── Dialogue de création de lien ──────────────────────────────────
  function openLinkDialog(fromKey, toKey, inputName) {
    const dlg = $('amDialog');
    const sources = Array.from(M.nodes.values()).filter((n) => n.outputs.length).sort((a, b) => a.key.localeCompare(b.key));
    const targets = Array.from(M.nodes.values()).sort((a, b) => a.key.localeCompare(b.key));
    const opt = (n, sel) => `<option value="${esc(n.key)}" ${sel === n.key ? 'selected' : ''}>${esc(n.key)}</option>`;
    dlg.innerHTML = `<div class="bg-slate-900 border border-slate-700 rounded-xl shadow-2xl w-full max-w-lg overflow-hidden">
      <div class="px-5 py-3 border-b border-slate-700 flex items-center gap-2 text-sm font-semibold text-cyan-300"><i class="fa-solid fa-link"></i>${esc(T('am.dlgTitle', 'Créer un lien'))}</div>
      <div class="p-5 space-y-3 text-xs">
        <div><label class="block text-slate-400 mb-1">${esc(T('am.dlgFrom', 'Route source (sa réponse)'))}</label>
          <select id="amDlgFrom" class="w-full bg-slate-800 border border-slate-700 rounded-md px-2 py-1.5 font-mono text-slate-200">${sources.map((n) => opt(n, fromKey)).join('')}</select></div>
        <div><label class="block text-slate-400 mb-1">${esc(T('am.dlgField', 'Champ de la réponse'))}</label>
          <select id="amDlgField" class="w-full bg-slate-800 border border-slate-700 rounded-md px-2 py-1.5 font-mono text-slate-200"></select></div>
        <div class="text-center text-slate-500"><i class="fa-solid fa-arrow-down"></i></div>
        <div><label class="block text-slate-400 mb-1">${esc(T('am.dlgTo', 'Route cible'))}</label>
          <select id="amDlgTo" class="w-full bg-slate-800 border border-slate-700 rounded-md px-2 py-1.5 font-mono text-slate-200">${targets.map((n) => opt(n, toKey)).join('')}</select></div>
        <div><label class="block text-slate-400 mb-1">${esc(T('am.dlgInput', 'Paramètre à alimenter'))}</label>
          <select id="amDlgInput" class="w-full bg-slate-800 border border-slate-700 rounded-md px-2 py-1.5 font-mono text-slate-200"></select></div>
        <div id="amDlgErr" class="hidden text-rose-400"></div>
      </div>
      <div class="px-5 py-3 border-t border-slate-700 bg-slate-800/50 flex justify-end gap-2">
        <button type="button" id="amDlgCancel" class="px-4 py-1.5 text-xs font-semibold rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-200 border border-slate-600">${esc(T('common.cancel', 'Annuler'))}</button>
        <button type="button" id="amDlgOk" class="px-4 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-slate-900 border border-cyan-500">${esc(T('am.dlgCreate', 'Créer le lien'))}</button>
      </div></div>`;
    dlg.classList.remove('hidden');

    const fromSel = $('amDlgFrom'); const fieldSel = $('amDlgField'); const toSel = $('amDlgTo'); const inSel = $('amDlgInput');
    const fillInputs = () => {
      const t = M.nodes.get(toSel.value);
      inSel.innerHTML = (t ? t.inputs : []).map((i) => `<option value="${esc(i.name)}">${esc(i.name)} (${esc(i.kind)}${i.required ? ', *' : ''})</option>`).join('');
      if (inputName && t && t.inputs.some((i) => i.name === inputName)) inSel.value = inputName;
    };
    const fillFields = () => {
      const s = M.nodes.get(fromSel.value);
      fieldSel.innerHTML = (s ? s.outputs : []).map((o) => `<option value="${esc(o.path)}">${esc(o.path)} (${esc(o.type)})</option>`).join('');
      suggest();
    };
    // Pré-sélection : champ de la source dont le nom correspond au paramètre cible
    const suggest = () => {
      const want = inSel.value.toLowerCase();
      const s = M.nodes.get(fromSel.value);
      const hit = s && s.outputs.find((o) => o.path.split('.').pop().replace(/\[\]/g, '').toLowerCase() === want);
      if (hit) fieldSel.value = hit.path;
    };
    if (!fromKey && sources.length && !fromSel.value) fromSel.selectedIndex = 0;
    fillInputs(); fillFields();
    fromSel.addEventListener('change', fillFields);
    toSel.addEventListener('change', () => { fillInputs(); suggest(); });
    inSel.addEventListener('change', suggest);
    $('amDlgCancel').onclick = () => dlg.classList.add('hidden');
    $('amDlgOk').onclick = () => {
      const from = fromSel.value; const to = toSel.value; const name = inSel.value; const path = fieldSel.value;
      const err = $('amDlgErr');
      const fail = (m) => { err.textContent = m; err.classList.remove('hidden'); };
      if (!from || !to || !name || !path) { fail(T('am.dlgIncomplete', 'Complétez tous les champs.')); return; }
      if (from === to) { fail(T('am.dlgSame', 'La source et la cible doivent être différentes.')); return; }
      if (wouldCycle(outAdjacency(), from, to)) { fail(T('am.cycle', 'Lien refusé : il créerait une boucle de dépendances.')); return; }
      M.doc.links[linkKey(to, name)] = { from, path, auto: false };
      dlg.classList.add('hidden');
      select(to);
      onLinksChanged();
    };
  }

  // ── Export / import / reprise d'une autre version ─────────────────
  function exportDoc() {
    saveDoc();
    const payload = { format: 'vivapi-api-map', version: 1, spec: M.specKey, exportedAt: new Date().toISOString(), nodes: M.doc.nodes, links: M.doc.links };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `api-map-${M.specKey.replace(/[^\w.-]+/g, '_')}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Applique des liens/positions importés en ignorant ceux dont une route n'existe pas dans la spec courante.
  function applyImported(links, nodes) {
    let dropped = 0;
    const clean = {};
    for (const [k, l] of Object.entries(links || {})) {
      const [to] = splitLinkKey(k);
      if (!M.nodes.has(to) || (l && !l.none && !M.nodes.has(l.from))) { dropped++; continue; }
      clean[k] = l;
    }
    M.doc.links = clean;
    M.doc.nodes = Object.assign({}, M.doc.nodes, Object.fromEntries(Object.entries(nodes || {}).filter(([k]) => M.nodes.has(k))));
    deriveAuto();
    for (const n of M.nodes.values()) { const d = M.doc.nodes[n.key]; if (d && typeof d.x === 'number') { n.x = d.x; n.y = d.y; } }
    saveDoc();
    renderGraph(); renderPanel(); updateRunBtn(); fitView(); reheat(0.15);
    return dropped;
  }

  async function onImportFile(e) {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    let data;
    try { data = JSON.parse(await f.text()); } catch { showNotice(T('am.importBad', 'Fichier JSON invalide.'), true); return; }
    if (!data || data.format !== 'vivapi-api-map' || typeof data.links !== 'object') { showNotice(T('am.importBad', 'Fichier JSON invalide.'), true); return; }
    if (data.spec !== M.specKey && typeof showConfirmModal === 'function') {
      const ok = await showConfirmModal({
        title: T('am.importTitle', 'Importer la carte'),
        message: T('am.importDiff', "Cette carte a été créée pour « {from} » et la spec active est « {to} ». Les liens vers des routes absentes seront ignorés. Continuer ?", { from: esc(data.spec || '?'), to: esc(M.specKey) }),
        icon: 'fa-solid fa-circle-question', iconClass: 'text-cyan-400',
        okLabel: T('common.yes', 'Oui'), cancelLabel: T('common.no', 'Non'),
        okStyle: 'bg-cyan-600 hover:bg-cyan-500 text-slate-900 border border-cyan-500',
        cancelStyle: 'bg-slate-700 hover:bg-slate-600 text-slate-200 border border-slate-600',
      });
      if (!ok) return;
    }
    const dropped = applyImported(data.links, data.nodes);
    showNotice(T('am.importDone', 'Carte importée ({n} lien(s) ignoré(s)).', { n: dropped }));
  }

  function onCopyFrom(e) {
    const k = e.target.value;
    e.target.value = '';
    if (!k) return;
    const src = readJson(LS_DOCS)[k];
    if (!src) return;
    const dropped = applyImported(src.links, src.nodes);
    showNotice(T('am.copyDone', 'Carte reprise depuis {from} ({n} lien(s) ignoré(s)).', { from: k, n: dropped }));
  }

  // ── Exécution ─────────────────────────────────────────────────────
  function parsePath(path) {
    const parts = [];
    String(path).split('.').forEach((seg) => {
      const m = seg.match(/^([^[\]]*)((?:\[\])*)$/);
      if (!m) { parts.push(seg); return; }
      if (m[1]) parts.push(m[1]);
      for (let i = 0; i < m[2].length / 2; i++) parts.push(ARR);
    });
    return parts;
  }
  function extract(cur, parts) {
    if (!parts.length) return cur;
    const [p, ...rest] = parts;
    if (p === ARR) {
      if (!Array.isArray(cur)) return undefined;
      for (const el of cur) {
        const v = extract(el, rest);
        if (v !== undefined && v !== null && v !== '') return v;
      }
      return undefined;
    }
    if (cur === null || cur === undefined) return undefined;
    return extract(cur[p], rest);
  }
  function scalar(v) {
    return (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') ? String(v) : undefined;
  }

  function topoOrder(keys) {
    const set = new Set(keys);
    const indeg = new Map(keys.map((k) => [k, 0]));
    const out = new Map();
    for (const e of M.edges) {
      if (!set.has(e.from) || !set.has(e.to)) continue;
      indeg.set(e.to, indeg.get(e.to) + 1);
      if (!out.has(e.from)) out.set(e.from, []);
      out.get(e.from).push(e.to);
    }
    const ready = keys.filter((k) => indeg.get(k) === 0).sort();
    const order = [];
    while (ready.length) {
      const k = ready.shift();
      order.push(k);
      for (const to of (out.get(k) || [])) {
        indeg.set(to, indeg.get(to) - 1);
        if (indeg.get(to) === 0) { ready.push(to); ready.sort(); }
      }
    }
    keys.forEach((k) => { if (!order.includes(k)) order.push(k); });   // reliquat (cycle importé)
    return order;
  }

  // ── Découverte d'offres par typologie ─────────────────────────────
  // Même logique que la vue Scénarios (fonctions d'index.html réutilisées telles quelles) :
  // familles → offres → classification de chaque offre (classifyOffer). Les typologies :
  //   open          : pas de séance (classifyOffer → 'open')
  //   dated         : date sans séance (PAS ENCORE implémenté : préparé mais désactivé)
  //   datedSession  : séance avec isFullDay=true (classifyOffer → 'dated')
  //   timed         : séance avec créneau horaire (classifyOffer → 'timed')
  const TYPOS = [
    { id: 'auto', cls: null, labelKey: 'am.typo.auto', label: 'Auto (séance horaire, sinon séance journée)' },
    { id: 'open', cls: 'open', labelKey: 'am.typo.open', label: 'Open (sans date ni séance)' },
    { id: 'dated', cls: null, disabled: true, labelKey: 'am.typo.dated', label: 'Daté (date sans séance), bientôt disponible' },
    { id: 'datedSession', cls: 'dated', labelKey: 'am.typo.datedSession', label: 'Daté avec séance (séance journée entière)' },
    { id: 'timed', cls: 'timed', labelKey: 'am.typo.timed', label: 'Séance (créneau horaire)' },
  ];
  const typoById = (id) => TYPOS.find((t) => t.id === id);
  const typoLabel = (id) => { const t = typoById(id); return t ? T(t.labelKey, t.label) : id; };
  const typoOfCls = (cls) => (TYPOS.find((t) => t.cls === cls.type && !t.disabled) || {}).id;
  // Typologie choisie pour la cible courante (stockée avec ses données initiales, sous « _typology »).
  function selectedTypo() {
    const v = initials()._typology;
    const t = typoById(v);
    return t && !t.disabled ? t.id : 'auto';
  }

  // État d'une exécution : familles, offres et classifications sont mis en cache pour que les
  // recherches successives (offre principale, puis variantes de typologie) ne refassent aucun appel.
  let D = null;
  function resetDisc() { D = { families: null, offers: new Map(), seen: new Set(), first: new Map(), entries: new Map(), offersSeen: 0, exhausted: false, mainId: '', error: '' }; }
  function discBase() {
    const collected = { code: initialValue('code') || 'default', locale: initialValue('locale') || 'fr-FR' };
    const famGiven = initials().familyCode;   // famille fournie : on n'explore qu'elle, comme en scénario
    if (famGiven) collected.familyCode = famGiven;
    return collected;
  }

  // Parcourt les offres jusqu'à ce que chacune des typologies demandées ait été rencontrée.
  async function scanFor(ids) {
    if (!D) resetDisc();
    const have = () => ids.every((id) => D.first.has(id));
    if (have() || D.exhausted || D.error) return;
    const collected = discBase();
    if (!D.families) {
      D.families = await enumerateFamilyCodes(collected, null);
      if (!D.families.length) { D.error = T('scn.noFamily', 'Aucune famille trouvée.'); return; }
    }
    for (const familyCode of D.families) {
      if (M.stop) throw new Error(T('am.rStopped', 'Exécution arrêtée'));
      const famCollected = Object.assign({}, collected, { familyCode });
      if (!D.offers.has(familyCode)) {
        const body = await callRouteForPrefill({ method: 'GET', path: '/api/v1/offer/findOfferCodesByFamily' }, famCollected);
        D.offers.set(familyCode, body ? flattenOfferCodes(body) : []);
      }
      for (const offerCode of D.offers.get(familyCode)) {
        if (M.stop) throw new Error(T('am.rStopped', 'Exécution arrêtée'));
        const k = `${familyCode}|${offerCode}`;
        if (D.seen.has(k)) continue;
        const cls = await classifyOffer(famCollected, offerCode);
        D.seen.add(k); D.offersSeen++;
        if (!cls) continue;
        if (cls.type !== 'open' && !cls.performanceCode) continue;
        const id = typoOfCls(cls);
        if (id && !D.first.has(id)) D.first.set(id, { familyCode, offerCode, cls });
        if (have()) return;
      }
    }
    D.exhausted = true;
  }

  // Construit les valeurs exposées aux routes (offre, séance, date, produit) pour une typologie.
  async function entryFor(id) {
    if (D.entries.has(id)) return D.entries.get(id);
    const f = D.first.get(id);
    const { familyCode, offerCode, cls } = f;
    const famCollected = Object.assign({}, discBase(), { familyCode });
    const productCode = await firstProductOf(famCollected, offerCode, cls);
    const entry = { type: cls.type, typology: id, familyCode, offerCode, productCode: productCode || '', productCodes: productCode || '' };
    if (cls.type !== 'open') {   // une offre open n'a ni séance, ni date, ni quota : ces champs restent absents
      const date = cls.performanceDate;
      const to = new Date(date); to.setDate(to.getDate() + 30);   // findCalendarDays borne la plage à 31 jours
      Object.assign(entry, {
        performanceCode: cls.performanceCode, date,
        dateFrom: date, dateTo: isNaN(to) ? date : to.toISOString().substring(0, 10),
        quotaCode: cls.quotaCode || '',
      });
    }
    D.entries.set(id, entry);
    return entry;
  }

  // Étape de découverte de la carte : offre de la typologie choisie (Auto = séance horaire, sinon
  // repli sur une séance journée entière).
  async function discoverOffer() {
    resetDisc();
    const want = selectedTypo();
    let id, fallback = false;
    if (want === 'auto') {
      await scanFor(['timed']);
      id = D.first.has('timed') ? 'timed' : (D.first.has('datedSession') ? 'datedSession' : '');
      fallback = id === 'datedSession';
    } else {
      await scanFor([want]);
      id = D.first.has(want) ? want : '';
    }
    if (D.error) return { error: D.error };
    if (!id) {
      const n = D.offersSeen, f = (D.families || []).length;
      return { error: want === 'auto'
        ? T('am.discNone', "Aucune offre horodatée ni datée trouvée ({n} offre(s) examinée(s) dans {f} famille(s)).", { n, f })
        : T('am.discNoTypo', "Aucune offre de typologie « {t} » trouvée ({n} offre(s) examinée(s) dans {f} famille(s)).", { t: typoLabel(want), n, f }) };
    }
    D.mainId = id;
    const entry = await entryFor(id);
    return fallback ? Object.assign({ fallback: true }, entry) : entry;
  }

  // findProductCodes accepte une offre avec ou sans séance : on l'appelle une fois par typologie
  // trouvée (open, daté avec séance, séance ; « daté » est préparé mais désactivé).
  const isProductCodesRoute = (n) => !n.virtual && n.route && lastSeg(n.path) === 'findProductCodes';
  const callStatus = (result) => {
    const http = result.statusCode || 0;
    const cat = typeof getResultCategory === 'function' ? getResultCategory(result) : 'SUCCESS';
    return http && http < 400 && result.valid !== false ? (cat === 'SCHEMA_WARNING' ? 'warn' : 'ok') : 'fail';
  };
  async function runTypologyVariants(n, params) {
    const variants = [];
    const mainLinked = activeLink(n.key, 'offerCode') && activeLink(n.key, 'offerCode').from === DISC_KEY;
    for (const t of TYPOS) {
      if (t.id === 'auto') continue;
      if (M.stop) break;
      if (t.disabled) { variants.push({ id: t.id, state: 'disabled' }); continue; }
      if (mainLinked && D && D.mainId === t.id) { variants.push({ id: t.id, state: 'main' }); continue; }   // déjà couverte par l'appel principal
      try {
        await scanFor([t.id]);
        if (!D.first.has(t.id)) { variants.push({ id: t.id, state: 'notfound' }); continue; }
        const e = await entryFor(t.id);
        const p = Object.assign({}, params);
        for (const inp of n.inputs) {
          if (inp.name !== 'familyCode' && !DISC_LINKED.includes(inp.name)) continue;
          if (e[inp.name] !== undefined && e[inp.name] !== '') p[inp.name] = e[inp.name]; else delete p[inp.name];
        }
        const t0 = Date.now();
        const { result, duration, error } = await callRoute(n.route, p);
        if (error || !result) variants.push({ id: t.id, state: 'fail', error: error || T('am.rNoResult', 'Aucun résultat'), duration: duration ?? Date.now() - t0 });
        else variants.push({ id: t.id, state: callStatus(result), httpCode: result.statusCode || 0, duration, requestUrl: result.requestUrl || '' });
      } catch (err) { variants.push({ id: t.id, state: 'fail', error: err.message }); }
    }
    return variants;
  }

  async function callRoute(route, userParams) {
    const fd = new FormData();
    fd.set('spec', new Blob([cachedYamlContent], { type: 'application/x-yaml' }), 'spec.yaml');
    fd.set('targetUrl', targetUrlInput.value);
    fd.set('clientId', clientIdInput.value);
    fd.set('clientSecret', clientSecretInput.value);
    fd.set('scope', scopeInput.value);
    fd.set('selectedRoutes', JSON.stringify([route]));
    fd.set('userParams', JSON.stringify(userParams));
    const bodies = {};
    if (route.hasBody && route.bodyTemplate) bodies[routeKey(route)] = route.bodyTemplate;
    fd.set('requestBodies', JSON.stringify(bodies));
    const t0 = Date.now();
    try {
      const res = await fetch('/api/validate-batch', { method: 'POST', body: fd });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch { throw new Error(`HTTP ${res.status}`); }
      if (!res.ok) throw new Error(data.error || data.details || `HTTP ${res.status}`);
      const result = (data.results || [])[0];
      const duration = Date.now() - t0;
      if (window._consoleLog && result) {
        window._consoleLog({
          type: result.valid ? 'BATCH' : 'ERROR', route: { method: route.method, path: route.path },
          status: result.statusCode, responseBody: result.responseBody, requestUrl: result.requestUrl,
          requestBody: bodies[routeKey(route)], duration, error: result.valid ? null : (result.errors && result.errors[0]) || null,
        });
      }
      return { result, duration };
    } catch (err) {
      if (window._consoleLog) window._consoleLog({ type: 'ERROR', route: { method: route.method, path: route.path }, error: err.message, duration: Date.now() - t0 });
      return { error: err.message, duration: Date.now() - t0 };
    }
  }

  function updateRunBtn() {
    const btn = $('amRunBtn');
    if (!btn) return;
    const label = $('amRunLabel');
    const icon = $('amRunIcon');
    const any = Array.from(M.nodes.values()).some((n) => nodeEnabled(n.key) && !nodeSkipped(n));
    btn.disabled = !M.running && (!any || !targetUrl() || M.loading);
    btn.title = !targetUrl() ? T('idx.submitMissing', 'Il manque : {items}', { items: T('pm.missTarget', 'une cible') }) : '';
    label.textContent = M.running ? T('am.stop', 'Arrêter') : T('am.run', 'Lancer le test complet');
    icon.className = `fa-solid ${M.running ? 'fa-stop' : 'fa-play'}`;
  }

  async function runAll() {
    if (M.running) { M.stop = true; return; }
    if (!targetUrl() || !cachedYamlContent) return;
    if (!clientSecretInput.value) { showNotice(T('sec.noSecret', "Aucun secret enregistré pour cette cible : définissez-le dans l'onglet Environnements."), true); return; }
    const missing = missingInitials();
    if (missing.length && typeof showConfirmModal === 'function') {
      const ok = await showConfirmModal({
        title: T('am.runTitle', 'Données initiales manquantes'),
        // Le message est inséré en HTML par showConfirmModal : on échappe les noms.
        message: T('am.runMissing', '{n} donnée(s) initiale(s) non renseignée(s) : {names}. Les routes concernées seront marquées « bloquées ». Lancer quand même ?', { n: missing.length, names: esc(missing.map((m) => m.name).join(', ')) }),
        icon: 'fa-solid fa-triangle-exclamation', iconClass: 'text-amber-400',
        okLabel: T('am.runAnyway', 'Lancer quand même'), cancelLabel: T('am.runFill', 'Les saisir'),
        okStyle: 'bg-cyan-600 hover:bg-cyan-500 text-slate-900 border border-cyan-500',
        cancelStyle: 'bg-slate-700 hover:bg-slate-600 text-slate-200 border border-slate-600',
      });
      if (!ok) { M.tab = 'init'; renderPanel(); return; }
    }
    try { if (typeof saveTargetConfig === 'function') saveTargetConfig(targetUrlInput.value, clientIdInput.value, scopeInput.value); } catch { /* ignore */ }

    M.running = true; M.stop = false;
    resetDisc();
    for (const n of M.nodes.values()) { n.last = null; n.status = nodeEnabled(n.key) ? (nodeSkipped(n) ? 'skipped' : 'idle') : 'off'; }
    const runnable = Array.from(M.nodes.values()).filter((n) => nodeEnabled(n.key) && !nodeSkipped(n)).map((n) => n.key);
    const order = topoOrder(runnable);
    const responses = new Map();
    const prog = $('amProgress');
    prog.classList.remove('hidden');
    updateRunBtn(); applyStyles(); M.tab = 'run'; renderPanel();

    let done = 0;
    for (const key of order) {
      if (M.stop) break;
      const n = M.nodes.get(key);
      prog.textContent = `${done}/${order.length}`;
      const params = {};
      let reason = '';
      for (const inp of n.inputs) {
        const link = activeLink(key, inp.name);
        if (link) {
          const src = M.nodes.get(link.from);
          if (!responses.has(link.from)) {
            const why = !nodeEnabled(link.from) ? T('am.rsrcOff', 'route source désactivée') : nodeSkipped(src) ? T('am.rsrcSkipped', 'route source non appelée (écriture)') : T('am.rsrcFailed', 'route source sans réponse exploitable');
            reason = `${inp.name} ← ${shortName(link.from)} : ${why}`; break;
          }
          const v = scalar(extract(responses.get(link.from), parsePath(link.path)));
          if (v === undefined && link.from === DISC_KEY) {
            // Champ que la typologie découverte ne fournit pas (ex. performanceCode pour une offre open).
            if (!inp.required) continue;   // entrée facultative : simplement omise
            const ty = responses.get(DISC_KEY) && responses.get(DISC_KEY).typology;
            reason = `${inp.name} ← ${T('am.discTag', 'Découverte')} : ${T('am.rNotApplicable', 'non applicable pour la typologie « {t} »', { t: typoLabel(ty) })}`; break;
          }
          if (v === undefined) { reason = `${inp.name} ← ${shortName(link.from)} · ${link.path} : ${T('am.rNoValue', 'valeur introuvable dans la réponse')}`; break; }
          params[inp.name] = v;
          continue;
        }
        const iv = initialValue(inp.name);
        if (iv !== '') params[inp.name] = iv;
        else if (needsValue(inp)) { reason = `${inp.name} : ${T('am.rMissingInit', 'donnée initiale manquante')}`; break; }
      }
      if (reason) {
        n.status = 'blocked'; n.last = { reason };
      } else if (n.virtual) {
        n.status = 'running'; applyStyles();
        const t0 = Date.now();
        let found;
        try { found = await discoverOffer(); } catch (err) { found = { error: err.message }; }
        const duration = Date.now() - t0;
        if (found.error) { n.status = 'fail'; n.last = { error: found.error, duration }; }
        else {
          n.status = found.fallback ? 'warn' : 'ok';   // repli (Auto) sur une séance journée entière = avertissement
          n.last = { data: found, duration };
          responses.set(key, found);
        }
      } else {
        n.status = 'running'; applyStyles();
        const { result, duration, error } = await callRoute(n.route, params);
        if (error || !result) {
          n.status = 'fail'; n.last = { error: error || T('am.rNoResult', 'Aucun résultat'), duration };
        } else {
          const http = result.statusCode || 0;
          n.status = callStatus(result);
          n.last = { result, httpCode: http, duration };
          if (isProductCodesRoute(n)) {
            // Même route testée avec chaque typologie trouvée en amont ; le pire résultat l'emporte.
            n.status = 'running'; applyStyles();
            const variants = await runTypologyVariants(n, params);
            n.last.variants = variants;
            const worst = [callStatus(result), ...variants.map((v) => v.state)];
            n.status = worst.includes('fail') ? 'fail' : worst.includes('warn') ? 'warn' : 'ok';
          }
          // Réponse exploitable par les routes suivantes dès qu'elle est un succès HTTP avec un corps.
          if (http && http < 400 && result.responseBody !== undefined && result.responseBody !== null) responses.set(key, result.responseBody);
        }
      }
      done++;
      applyStyles(); renderPanel();
    }
    // Routes jamais atteintes (arrêt manuel)
    for (const n of M.nodes.values()) if (n.status === 'idle' && nodeEnabled(n.key) && !nodeSkipped(n) && M.stop) { n.status = 'blocked'; n.last = { reason: T('am.rStopped', 'Exécution arrêtée') }; }
    M.running = false;
    prog.textContent = `${done}/${order.length}`;
    updateRunBtn(); applyStyles(); renderPanel();
  }

  // ── Chargement de la spec (liste des champs de réponse) ───────────
  async function fetchIo() {
    const cacheKey = `${M.specKey}|${cachedYamlContent.length}`;
    if (M.ioCache.has(cacheKey)) return M.ioCache.get(cacheKey);
    const fd = new FormData();
    fd.set('spec', new Blob([cachedYamlContent], { type: 'application/x-yaml' }), 'spec.yaml');
    const res = await fetch('/api/spec-io', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    M.ioCache.set(cacheKey, data.routes || []);
    return data.routes || [];
  }

  function setOverlay(msg) {
    const el = $('amOverlay');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }

  function signature() {
    const routes = typeof detectedRoutes !== 'undefined' ? detectedRoutes : [];
    return `${currentSpecKey()}|${routes.length}|${routes.length ? routeKey(routes[0]) + routeKey(routes[routes.length - 1]) : ''}|${typeof cachedYamlContent === 'string' ? cachedYamlContent.length : 0}`;
  }

  async function load() {
    const routes = typeof detectedRoutes !== 'undefined' ? detectedRoutes : [];
    M.sig = signature();
    M.specKey = currentSpecKey();
    M.sel = null;
    if (!routes.length || typeof cachedYamlContent !== 'string' || !cachedYamlContent) {
      M.nodes = new Map(); M.edges = []; M.doc = { nodes: {}, links: {} };
      renderGraph(); renderPanel(); setOverlay(T('am.noSpec', 'Chargez une spec YAML pour afficher la carte.')); updateRunBtn();
      return;
    }
    M.loading = true; setOverlay(T('am.loading', 'Analyse de la spec…')); updateRunBtn();
    const sigAtStart = M.sig;
    try {
      const io = await fetchIo();
      if (sigAtStart !== M.sig) return;   // une autre spec a été chargée entre-temps
      buildModel(io);
      ensureDoc();
      M.loadError = '';
    } catch (err) {
      M.loadError = err.message;
      buildModel([]);
      ensureDoc();
      showNotice(T('am.ioError', "Analyse des réponses impossible : {msg}. Les liens automatiques ne sont pas disponibles.", { msg: err.message }), true);
    }
    M.loading = false; setOverlay('');
    M.userMoved = false;
    renderGraph(); renderPanel(); updateRunBtn();
    sizeCanvas(); fitView(); reheat(0.3);
  }

  // ── API publique ──────────────────────────────────────────────────
  window.AM = {
    setActive(on) {
      M.active = !!on;
      buildShell();
      $('amRoot').classList.toggle('hidden', !M.active);
      $('amHeaderTools').classList.toggle('hidden', !M.active);
      if (!M.active) { if (M.raf) { cancelAnimationFrame(M.raf); M.raf = 0; } return; }
      sizeCanvas();
      if (signature() !== M.sig) load(); else { renderPanel(); updateRunBtn(); if (!M.viewReady) fitView(); reheat(0.1); }
    },
    onRoutesChanged() {
      if (!M.built || !M.active) return;
      if (signature() !== M.sig) load();
    },
    onTargetChanged() {
      applyAccess();
      if (!M.built || !M.active) return;
      applyStyles(); renderPanel(); updateRunBtn();
    },
  };

  // Le mode « Test complet » est un scénario pour la matrice de droits (id full-api-test).
  function applyAccess() {
    const b = $('modeFullBtn');
    if (!b) return;
    const allowed = !window.Auth || !window.Auth.isAllowed || window.Auth.isAllowed('scenarios', FULL_ID);
    b.classList.toggle('hidden', !allowed);
  }

  document.addEventListener('i18n:ready', () => { if (M.built && M.active) { renderPanel(); updateRunBtn(); } });
  document.addEventListener('i18n:changed', () => { if (M.built && M.active) { renderPanel(); updateRunBtn(); } });

  buildShell();
  applyAccess();
})();
