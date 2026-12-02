/* ════════════════════════════════════════════════════════════════════
 * Vue manuelle "type Postman" (remplace l'ancien envoi par lot du mode Manuel).
 *
 *  - Panneau gauche : routes de la spec, groupées par tag, avec recherche.
 *  - Barre d'URL éditable (indicateur « URL modifiée » + retour à l'URL générée).
 *  - Paramètres (path/query + variables {{x}} du corps) : chaque paramètre a un indicateur 💾
 *    pour mémoriser sa valeur POUR LA CIBLE courante (partagée par nom entre les routes).
 *  - Bloc réponse sous les paramètres (corps, écarts de schéma, schéma attendu).
 *  - Mode comparatif : même route envoyée à deux cibles (A / B), onglets de paramètres,
 *    les deux URL visibles en même temps, deux réponses côte à côte + diff JSON.
 *
 * Dépend de l'inline script d'index.html (variables globales : detectedRoutes, cachedYamlContent,
 * targetSelect, targetUrlInput, clientIdInput, clientSecretInput, scopeInput, currentEnv, tr,
 * getResultCategory, saveTargetConfig, decryptSecret) et de window.Auth.
 * Le serveur est appelé via /api/validate-batch (une seule route, + urlOverrides si l'URL est modifiée).
 * ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const LS_SAVED_PARAMS = 'validator_pm_saved_params';   // { [targetUrl]: { [paramName]: value } }
  const LS_BODIES = 'validator_pm_bodies';               // { [targetUrl]: { "METHOD path": json } }
  const LS_LEGACY_BODIES = 'validator_bodies_by_url';    // ancienne vue (lecture seule, repli)
  const LS_COMPARE = 'validator_pm_compare';
  const LS_LAST_ROUTE = 'validator_pm_last_route';
  const LS_TARGET_B = 'validator_pm_target_b';
  const MAX_DIFF = 300;

  const METHOD_COLORS = {
    GET: 'text-emerald-400 bg-emerald-950/60 border-emerald-800',
    POST: 'text-sky-400 bg-sky-950/60 border-sky-800',
    PUT: 'text-amber-400 bg-amber-950/60 border-amber-800',
    DELETE: 'text-rose-400 bg-rose-950/60 border-rose-800',
    PATCH: 'text-purple-400 bg-purple-950/60 border-purple-800',
  };
  const ENV_BORDER = { dev: 'border-emerald-500', preprod: 'border-amber-400', prod: 'border-rose-500' };
  const ENV_ICON = { dev: 'text-emerald-400', preprod: 'text-amber-400', prod: 'text-rose-400' };
  const TAB_CHIP = {
    A: 'bg-indigo-950 border-indigo-700 text-indigo-300',
    B: 'bg-fuchsia-950 border-fuchsia-700 text-fuchsia-300',
  };
  const CATEGORY = {
    SUCCESS: ['pm.cat.ok', 'Conforme', 'bg-emerald-950/80 text-emerald-300 border-emerald-700'],
    SCHEMA_WARNING: ['pm.cat.warn', 'Conforme avec avertissements', 'bg-amber-950/80 text-amber-300 border-amber-700'],
    DECLARED_ERROR: ['pm.cat.declared', 'Erreur prévue au YAML', 'bg-amber-950/80 text-amber-300 border-amber-700'],
    UNDECLARED_ERROR: ['pm.cat.undeclared', 'Code HTTP non déclaré', 'bg-purple-950/80 text-purple-300 border-purple-700'],
    SCHEMA_ERROR: ['pm.cat.schema', 'Non conforme au schéma', 'bg-rose-950/80 text-rose-300 border-rose-700'],
    UNHANDLED_ERROR: ['pm.cat.unhandled', 'Code HTTP non géré', 'bg-cyan-950/80 text-cyan-300 border-cyan-700'],
  };

  const $ = (id) => document.getElementById(id);
  const T = (key, fallback, vars) => (typeof tr === 'function' ? tr(key, fallback, vars) : fallback);
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function newTab() { return { values: {}, bodies: {}, override: null, resps: {}, respView: 'body' }; }

  // Dernière réponse par route et par onglet : changer de route affiche la réponse de CETTE route
  // (ou rien si elle n'a pas été appelée).
  const getResp = (tab) => (S.route ? S.tabs[tab].resps[routeKey(S.route)] || null : null);

  const S = {
    active: false,
    built: false,
    compare: false,
    route: null,
    search: '',
    open: new Set(),          // tags dépliés
    tab: 'A',                 // onglet d'édition courant
    sub: 'params',            // 'params' | 'body'
    tabs: { A: newTab(), B: newTab() },
    diffStruct: false,
    busy: false,
  };
  try { S.compare = localStorage.getItem(LS_COMPARE) === '1'; } catch { /* ignore */ }

  // ── Stockage local ────────────────────────────────────────────────
  function readJson(key) { try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch { return {}; } }
  function writeJson(key, obj) { try { localStorage.setItem(key, JSON.stringify(obj)); } catch { /* ignore */ } }

  function savedMap(url) { return url ? (readJson(LS_SAVED_PARAMS)[url] || {}) : {}; }
  function writeSavedMap(url, map) {
    if (!url) return;
    const all = readJson(LS_SAVED_PARAMS);
    if (Object.keys(map).length) all[url] = map; else delete all[url];
    writeJson(LS_SAVED_PARAMS, all);
  }

  const routeKey = (r) => `${r.method.toUpperCase()} ${r.path}`;

  function savedBody(url, key) {
    if (!url) return undefined;
    const own = readJson(LS_BODIES)[url];
    if (own && own[key] !== undefined) return own[key];
    const legacy = readJson(LS_LEGACY_BODIES)[url];
    return legacy && legacy[key] !== undefined ? legacy[key] : undefined;
  }
  function writeBody(url, key, value) {
    if (!url) return;
    const all = readJson(LS_BODIES);
    all[url] = all[url] || {};
    all[url][key] = value;
    writeJson(LS_BODIES, all);
  }

  // ── Contexte des deux cibles ──────────────────────────────────────
  function allTargets() {
    const cfg = window.Auth && window.Auth.getConfig ? window.Auth.getConfig() : null;
    return cfg && Array.isArray(cfg.targets) ? cfg.targets : [];
  }
  function allowedTargets() {
    let list = allTargets();
    const allowedEnvs = window.Auth && window.Auth.allowedList ? window.Auth.allowedList('environments') : null;
    if (Array.isArray(allowedEnvs)) list = list.filter((x) => allowedEnvs.includes(x.env));
    return list;
  }

  function ctx(tab) {
    if (tab === 'A') {
      const url = targetUrlInput.value.trim();
      const opt = targetSelect.options[targetSelect.selectedIndex];
      return {
        url, baseUrl: url.replace(/\/$/, ''),
        clientId: clientIdInput.value, secret: clientSecretInput.value, scope: scopeInput.value,
        env: currentEnv(), label: targetSelect.value && opt ? opt.textContent : '',
      };
    }
    const id = $('targetSelectB') ? $('targetSelectB').value : '';
    const tg = allTargets().find((x) => x.id === id);
    if (!tg) return { url: '', baseUrl: '', clientId: '', secret: '', scope: 'b2c', env: 'dev', label: '' };
    const url = String(tg.url || '').trim();
    return {
      url, baseUrl: url.replace(/\/$/, ''),
      clientId: tg.clientId || '', secret: $('clientSecretB').value, scope: tg.scope || 'b2c',
      env: tg.env || 'dev', label: `[${String(tg.env || '').toUpperCase()}] ${tg.label}`,
    };
  }

  // ── Paramètres de la route ────────────────────────────────────────
  function routeParams(route) {
    const list = (route.parameters || []).filter((p) => p.in === 'path' || p.in === 'query')
      .slice().sort((a, b) => (a.in === b.in ? 0 : a.in === 'path' ? -1 : 1));
    const names = new Set(list.map((p) => p.name));
    const vars = [];
    if (route.hasBody && route.bodyTemplate) {
      for (const m of route.bodyTemplate.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)) {
        if (!names.has(m[1]) && !vars.includes(m[1])) vars.push(m[1]);
      }
    }
    return { list, vars };
  }

  function defaultFor(p) {
    const d = p.example ?? (p.schema && (p.schema.example ?? p.schema.default));
    if (d !== undefined && d !== null) return String(d);
    return p.name === 'locale' ? 'fr-FR' : '';
  }

  // Valeur d'un paramètre pour un onglet : saisie en session > sauvegardée (cible) > défaut du YAML.
  function valueOf(tab, name, def) {
    const t = S.tabs[tab];
    if (t.values[name] !== undefined) return t.values[name];
    const sv = savedMap(ctx(tab).url);
    if (Object.prototype.hasOwnProperty.call(sv, name)) return sv[name];
    return def;
  }

  // Reproduit la construction d'URL du serveur (resolvePathParameters / resolveQueryParameters).
  function buildUrl(tab) {
    const c = ctx(tab);
    if (!c.baseUrl || !S.route) return '';
    const { list } = routeParams(S.route);
    const path = S.route.path.replace(/\{([^}]+)\}/g, (_m, name) => {
      const p = list.find((x) => x.in === 'path' && x.name === name);
      const v = valueOf(tab, name, p ? defaultFor(p) : '');
      if (v !== '') return encodeURIComponent(v);
      if (!p) return '1';
      const type = p.schema && p.schema.type;
      if (type === 'integer' || type === 'number') return '1';
      if (type === 'boolean') return 'true';
      return encodeURIComponent(name);
    });
    const q = new URLSearchParams();
    list.filter((p) => p.in === 'query').forEach((p) => {
      const v = valueOf(tab, p.name, defaultFor(p));
      if (v !== '') q.append(p.name, v);
    });
    const qs = q.toString();
    return c.baseUrl + path + (qs ? '?' + qs : '');
  }

  function overrideValid(tab) {
    const ov = S.tabs[tab].override;
    if (ov === null || ov.trim() === '') return true;
    const base = ctx(tab).baseUrl;
    return !!base && (ov === base || ov.startsWith(base + '/') || ov.startsWith(base + '?'));
  }

  function getBody(tab) {
    if (!S.route || !S.route.hasBody) return '';
    const key = routeKey(S.route);
    const t = S.tabs[tab];
    if (t.bodies[key] !== undefined) return t.bodies[key];
    const sv = savedBody(ctx(tab).url, key);
    return sv !== undefined ? sv : (S.route.bodyTemplate || '');
  }

  function validJsonBody(text) {
    const v = String(text || '').trim();
    if (v === '') return true;
    const probe = v.replace(/"\s*\{\{[^}]*\}\}\s*"/g, '"_"').replace(/\{\{[^}]*\}\}/g, '"_"');
    try { JSON.parse(probe); return true; } catch { return false; }
  }

  // ── Coque de la vue ───────────────────────────────────────────────
  function buildShell() {
    if (S.built) return;
    const root = $('pmRoot');
    root.innerHTML = `
      <aside class="bg-slate-800/80 border border-slate-700/80 rounded-xl overflow-hidden flex flex-col lg:sticky lg:top-2 max-h-[calc(100vh-18rem)] min-h-[16rem]">
        <div class="p-2 border-b border-slate-700/80 relative">
          <i class="fa-solid fa-magnifying-glass absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 text-[10px] pointer-events-none"></i>
          <input id="pmSearch" type="text" autocomplete="off"
            class="w-full bg-slate-900/80 border border-slate-700 rounded-lg pl-7 pr-2 py-1.5 text-xs font-mono text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition">
        </div>
        <div id="pmRouteList" class="overflow-y-auto flex-1 text-xs"></div>
      </aside>
      <section class="min-w-0 flex flex-col gap-3">
        <div id="pmUrlBars" class="flex flex-col gap-2"></div>
        <div id="pmEditor" class="bg-slate-800/80 border border-slate-700/80 rounded-xl overflow-hidden"></div>
        <div id="pmResponses"></div>
      </section>`;

    $('pmSearch').addEventListener('input', (e) => { S.search = e.target.value.trim().toLowerCase(); renderSidebar(); });
    $('pmRouteList').addEventListener('click', onSidebarClick);
    $('pmUrlBars').addEventListener('input', onUrlInput);
    $('pmUrlBars').addEventListener('click', onUrlClick);
    $('pmEditor').addEventListener('click', onEditorClick);
    $('pmEditor').addEventListener('input', onEditorInput);
    $('pmResponses').addEventListener('click', onResponseClick);
    $('pmResponses').addEventListener('change', (e) => {
      if (e.target.id === 'pmDiffStruct') { S.diffStruct = e.target.checked; renderResponses(); }
    });

    $('pmSendBtn').addEventListener('click', send);
    $('pmCompareBtn').addEventListener('click', () => setCompare(!S.compare));
    $('targetSelectB').addEventListener('change', onTargetBChange);
    document.addEventListener('keydown', (e) => {
      if (S.active && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); }
    });
    S.built = true;
  }

  function applyStaticTexts() {
    const s = $('pmSearch');
    if (s) s.placeholder = T('pm.search', 'Rechercher une route…');
  }

  // ── Panneau gauche ────────────────────────────────────────────────
  function routeAllowed(r) {
    return !window.Auth || !window.Auth.isAllowed || window.Auth.isAllowed('routes', routeKey(r));
  }

  function renderSidebar() {
    const el = $('pmRouteList');
    if (!el) return;
    const routes = Array.isArray(detectedRoutes) ? detectedRoutes : [];
    if (!routes.length) {
      el.innerHTML = `<div class="text-slate-500 italic text-center py-6 px-3">${esc(T('pm.noRoutes', 'Aucune route. Chargez une spec YAML.'))}</div>`;
      return;
    }
    const q = S.search;
    const grouped = new Map();
    (Array.isArray(detectedTagOrder) ? detectedTagOrder : []).forEach((t) => grouped.set(t, []));
    routes.forEach((r, i) => {
      if (!routeAllowed(r)) return;
      if (q && !`${r.method} ${r.path} ${r.summary || ''} ${r.tag || ''}`.toLowerCase().includes(q)) return;
      const tag = r.tag || '—';
      if (!grouped.has(tag)) grouped.set(tag, []);
      grouped.get(tag).push({ r, i });
    });
    const selKey = S.route ? routeKey(S.route) : null;
    let html = '';
    for (const [tag, items] of grouped) {
      if (!items.length) continue;
      const open = q ? true : S.open.has(tag);
      const rows = open ? items.map(({ r, i }) => {
        const active = routeKey(r) === selKey;
        const color = METHOD_COLORS[r.method] || 'text-slate-300 bg-slate-800 border-slate-700';
        return `<button type="button" data-pm-route="${i}" title="${esc(r.summary || r.path)}"
          class="w-full text-left flex items-center gap-2 px-3 py-1.5 border-b border-slate-800/60 transition ${active ? 'bg-amber-950/40 border-l-2 border-l-amber-500' : 'hover:bg-slate-800/70'}">
          <span class="font-mono text-[9px] font-bold px-1 py-0.5 rounded border flex-shrink-0 w-12 text-center ${color}">${esc(r.method)}</span>
          <span class="font-mono text-slate-200 truncate">${esc(r.path.replace(/^\/api\/v1\//, ''))}</span>
        </button>`;
      }).join('') : '';
      html += `<div>
        <button type="button" data-pm-tag="${esc(tag)}" class="w-full flex items-center gap-2 px-3 py-2 bg-slate-900/70 border-b border-slate-700/80 text-left select-none hover:bg-slate-900 transition">
          <i class="fa-solid fa-chevron-down text-slate-500 text-[9px] transition-transform ${open ? '' : 'rotate-[-90deg]'}"></i>
          <span class="text-[11px] font-semibold text-amber-300 uppercase tracking-wide truncate">${esc(tag)}</span>
          <span class="text-[10px] text-slate-500 ml-auto">${items.length}</span>
        </button>${rows}</div>`;
    }
    el.innerHTML = html || `<div class="text-slate-500 italic text-center py-6 px-3">${esc(T('pm.noRoutes', 'Aucune route. Chargez une spec YAML.'))}</div>`;
  }

  function onSidebarClick(e) {
    const routeBtn = e.target.closest('[data-pm-route]');
    if (routeBtn) { selectRoute(detectedRoutes[parseInt(routeBtn.dataset.pmRoute, 10)]); return; }
    const tagBtn = e.target.closest('[data-pm-tag]');
    if (tagBtn) {
      const tag = tagBtn.dataset.pmTag;
      if (S.open.has(tag)) S.open.delete(tag); else S.open.add(tag);
      renderSidebar();
    }
  }

  function selectRoute(r) {
    if (!r) return;
    S.route = r;
    S.tabs.A.override = null; S.tabs.B.override = null;
    S.sub = 'params';
    S.open.add(r.tag || '—');
    try { localStorage.setItem(LS_LAST_ROUTE, routeKey(r)); } catch { /* ignore */ }
    renderAll();
  }

  // ── Barres d'URL ──────────────────────────────────────────────────
  function tabsInUse() { return S.compare ? ['A', 'B'] : ['A']; }

  function renderUrlBars() {
    const el = $('pmUrlBars');
    if (!el) return;
    if (!S.route) {
      el.innerHTML = `<div class="bg-slate-800/80 border border-slate-700/80 rounded-xl px-4 py-3 text-xs text-slate-500 italic">${esc(T('pm.pickRoute', 'Choisissez une route dans la liste de gauche.'))}</div>`;
      return;
    }
    const color = METHOD_COLORS[S.route.method] || 'text-slate-300 bg-slate-800 border-slate-700';
    el.innerHTML = tabsInUse().map((tab) => `
      <div class="bg-slate-800/80 border border-slate-700/80 rounded-xl px-3 py-2">
        <div class="flex items-center gap-2">
          ${S.compare ? `<span class="text-[11px] font-bold px-2 py-1 rounded-md border ${TAB_CHIP[tab]}">${tab}</span>` : ''}
          <span class="font-mono text-xs font-bold px-2.5 py-1.5 rounded-md border w-20 text-center flex-shrink-0 ${color}">${esc(S.route.method)}</span>
          <input id="pmUrl-${tab}" data-tab="${tab}" type="text" spellcheck="false" autocomplete="off"
            class="pm-url flex-1 min-w-0 font-mono text-xs bg-slate-900 border border-slate-700 rounded-md px-2.5 py-1.5 text-slate-100 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition">
          <span id="pmMod-${tab}" class="hidden text-[10px] font-bold px-2 py-1 rounded-md bg-amber-950 border border-amber-700 text-amber-300 whitespace-nowrap flex-shrink-0"
            title="${esc(T('pm.urlModifiedTip', "Cette URL a été modifiée à la main : elle est appelée telle quelle (les paramètres ne la régénèrent plus)."))}">
            <i class="fa-solid fa-pen mr-1"></i>${esc(T('pm.urlModified', 'URL modifiée'))}</span>
          <button type="button" id="pmReset-${tab}" data-pm-url-reset="${tab}" class="hidden text-xs px-2 py-1.5 rounded-md border border-slate-600 bg-slate-700 hover:bg-amber-600 hover:text-slate-900 text-slate-200 transition flex-shrink-0"
            title="${esc(T('pm.urlReset', "Revenir à l'URL générée"))}"><i class="fa-solid fa-rotate-left"></i></button>
        </div>
        <div id="pmUrlErr-${tab}" class="hidden mt-1 text-[10px] text-rose-400"></div>
      </div>`).join('');
    refreshUrls();
  }

  function refreshUrls() {
    if (!S.route) return;
    tabsInUse().forEach((tab) => {
      const input = $(`pmUrl-${tab}`);
      if (!input) return;
      const t = S.tabs[tab];
      const auto = buildUrl(tab);
      input.placeholder = S.route.path;
      if (t.override === null) { if (input.value !== auto) input.value = auto; }
      else if (document.activeElement !== input && input.value !== t.override) input.value = t.override;
      const modified = t.override !== null;
      $(`pmMod-${tab}`).classList.toggle('hidden', !modified);
      $(`pmReset-${tab}`).classList.toggle('hidden', !modified);
      input.classList.toggle('border-amber-500/70', modified);
      const err = $(`pmUrlErr-${tab}`);
      const ok = overrideValid(tab);
      err.classList.toggle('hidden', ok);
      if (!ok) err.textContent = T('pm.urlOutOfTarget', "L'URL doit commencer par la cible choisie : {base}", { base: ctx(tab).baseUrl || '—' });
      input.classList.toggle('border-rose-500', !ok);
    });
  }

  function onUrlInput(e) {
    const input = e.target.closest('.pm-url');
    if (!input) return;
    const tab = input.dataset.tab;
    S.tabs[tab].override = input.value === buildUrl(tab) ? null : input.value;
    refreshUrls();
  }

  function onUrlClick(e) {
    const btn = e.target.closest('[data-pm-url-reset]');
    if (!btn) return;
    S.tabs[btn.dataset.pmUrlReset].override = null;
    refreshUrls();
  }

  // ── Éditeur (paramètres / corps) ──────────────────────────────────
  function renderEditor() {
    const el = $('pmEditor');
    if (!el) return;
    if (!S.route) { el.innerHTML = ''; el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const r = S.route;
    if (S.sub === 'body' && !r.hasBody) S.sub = 'params';
    const { list, vars } = routeParams(r);
    const nParams = list.length + vars.length;

    let head = '';
    if (S.compare) {
      head += `<div class="flex items-center gap-1 px-2 pt-2 border-b border-slate-700/80 bg-slate-900/50">
        ${['A', 'B'].map((tab) => {
          const c = ctx(tab);
          const on = S.tab === tab;
          return `<button type="button" data-pm-tab="${tab}" class="px-3 py-1.5 text-xs font-semibold rounded-t-lg border border-b-0 transition flex items-center gap-2 ${on ? TAB_CHIP[tab] : 'border-transparent text-slate-400 hover:text-slate-200'}">
            <span class="font-bold">${tab}</span><span class="font-mono text-[10px] truncate max-w-[200px]">${esc(c.label || T('pm.noTargetShort', '(aucune cible)'))}</span></button>`;
        }).join('')}
        <button type="button" data-pm-copy class="ml-auto mb-1 text-[10px] px-2 py-1 rounded-md border border-slate-600 bg-slate-800 hover:bg-fuchsia-700 hover:text-white text-slate-300 transition"
          title="${esc(T('pm.copyABTip', 'Copier les valeurs et le corps de A vers B'))}"><i class="fa-solid fa-arrow-right-arrow-left mr-1"></i>${esc(T('pm.copyAB', 'Copier A → B'))}</button>
      </div>`;
    }
    head += `<div class="flex items-center gap-4 px-4 border-b border-slate-700/60 text-xs">
      <button type="button" data-pm-sub="params" class="py-2 border-b-2 transition ${S.sub === 'params' ? 'border-amber-500 text-amber-300 font-semibold' : 'border-transparent text-slate-400 hover:text-slate-200'}">${esc(T('pm.params', 'Paramètres'))} <span class="text-[10px] text-slate-500">${nParams}</span></button>
      ${r.hasBody ? `<button type="button" data-pm-sub="body" class="py-2 border-b-2 transition ${S.sub === 'body' ? 'border-amber-500 text-amber-300 font-semibold' : 'border-transparent text-slate-400 hover:text-slate-200'}">${esc(T('pm.body', 'Corps'))}</button>` : ''}
      ${r.summary ? `<span class="ml-auto text-[10px] text-slate-500 italic truncate">${esc(r.summary)}</span>` : ''}
    </div>`;

    el.innerHTML = head + (S.sub === 'body' ? bodyHtml(S.tab) : paramsHtml(S.tab));
    if (S.sub === 'body') updateBodyState(S.tab);
  }

  function paramsHtml(tab) {
    const { list, vars } = routeParams(S.route);
    if (!list.length && !vars.length) {
      return `<div class="px-4 py-5 text-xs text-slate-500 italic">${esc(T('pm.noParams', "Cette route n'a aucun paramètre."))}</div>`;
    }
    const c = ctx(tab);
    const saved = savedMap(c.url);
    const inBadge = {
      path: 'bg-violet-950/80 border-violet-700 text-violet-300',
      query: 'bg-sky-950/80 border-sky-700 text-sky-300',
      body: 'bg-amber-950/80 border-amber-700 text-amber-300',
    };
    const all = [...list, ...vars.map((n) => ({ name: n, in: 'body' }))];
    const rows = all.map((p) => {
      const def = p.in === 'body' ? '' : defaultFor(p);
      const val = valueOf(tab, p.name, def);
      const isSaved = Object.prototype.hasOwnProperty.call(saved, p.name);
      const tip = p.description ? ` title="${esc(p.description)}"` : '';
      const type = p.schema && p.schema.type ? p.schema.type : '';
      return `<div class="grid grid-cols-[minmax(9rem,15rem)_minmax(0,1fr)_auto] items-center gap-2 px-4 py-1.5 border-b border-slate-800/70">
        <div class="flex items-center gap-1.5 min-w-0"${tip}>
          <span class="text-[9px] font-bold px-1.5 py-0.5 rounded border flex-shrink-0 ${inBadge[p.in]}">${p.in === 'body' ? '{{ }}' : p.in}</span>
          <span class="font-mono text-xs font-semibold text-slate-200 truncate">${esc(p.name)}${p.required ? '<span class="text-rose-400"> *</span>' : ''}</span>
          ${type ? `<span class="text-[9px] text-slate-600 flex-shrink-0">${esc(type)}</span>` : ''}
        </div>
        <input type="text" class="pm-param w-full bg-slate-900 border border-slate-700 rounded-md px-2.5 py-1.5 text-xs font-mono text-slate-100 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition"
          data-name="${esc(p.name)}" data-def="${esc(def)}" placeholder="${esc(def || p.name)}" value="${esc(val)}" autocomplete="off">
        <button type="button" data-pm-save="${esc(p.name)}" ${c.url ? '' : 'disabled'}
          class="w-7 h-7 rounded-md border flex items-center justify-center text-xs transition disabled:opacity-40 disabled:cursor-not-allowed ${isSaved ? 'bg-indigo-600 border-indigo-400 text-white' : 'bg-slate-800 border-slate-600 text-slate-500 hover:text-indigo-300 hover:border-indigo-500'}"
          title="${esc(saveTitle(isSaved, c))}"><i class="fa-solid fa-floppy-disk"></i></button>
      </div>`;
    }).join('');
    return `<div>
      <div class="grid grid-cols-[minmax(9rem,15rem)_minmax(0,1fr)_auto] gap-2 px-4 py-1.5 bg-slate-900/50 text-[10px] uppercase tracking-wide text-slate-500 font-semibold border-b border-slate-700/60">
        <span>${esc(T('pm.colParam', 'Paramètre'))}</span><span>${esc(T('pm.colValue', 'Valeur'))}</span><span class="w-7 text-center"><i class="fa-solid fa-floppy-disk"></i></span>
      </div>${rows}</div>`;
  }

  function saveTitle(isSaved, c) {
    if (!c.url) return T('pm.saveNoTarget', 'Choisissez une cible pour sauvegarder');
    return isSaved
      ? T('pm.saved', 'Sauvegardé pour {target} : cliquer pour retirer', { target: c.label || c.url })
      : T('pm.save', 'Sauvegarder cette valeur pour {target}', { target: c.label || c.url });
  }

  function bodyHtml(tab) {
    return `<div>
      <div class="flex items-center gap-3 px-4 py-1.5 bg-slate-900/50 border-b border-slate-700/60 text-[10px] text-slate-500">
        <span>${esc(T('pm.bodyHint', 'JSON. {{variable}} est remplacé par le paramètre du même nom.'))}</span>
        <span id="pmBodyState-${tab}" class="font-semibold"></span>
        <span class="ml-auto">${esc(T('pm.bodyAuto', 'Sauvegardé automatiquement pour cette cible.'))}</span>
        <button type="button" data-pm-body-reset class="px-2 py-0.5 rounded border border-slate-600 bg-slate-800 hover:bg-indigo-600 hover:text-white text-slate-300 transition"><i class="fa-solid fa-rotate-left mr-1"></i>${esc(T('pm.bodyReset', 'Réinitialiser'))}</button>
      </div>
      <textarea id="pmBody-${tab}" data-tab="${tab}" class="pm-body w-full bg-slate-950 text-sky-300 font-mono text-[11px] p-3 focus:outline-none resize-y leading-relaxed block" rows="14" spellcheck="false">${esc(getBody(tab))}</textarea>
    </div>`;
  }

  function updateBodyState(tab) {
    const ta = $(`pmBody-${tab}`);
    const st = $(`pmBodyState-${tab}`);
    if (!ta || !st) return;
    const ok = validJsonBody(ta.value);
    st.textContent = ok ? T('pm.bodyOk', 'JSON valide') : T('pm.bodyInvalid', 'JSON invalide');
    st.className = `font-semibold ${ok ? 'text-emerald-400' : 'text-rose-400'}`;
    ta.classList.toggle('ring-1', !ok);
    ta.classList.toggle('ring-rose-500', !ok);
  }

  let bodyTimer = null;
  function onEditorInput(e) {
    const p = e.target.closest('.pm-param');
    if (p) {
      const tab = S.tab;
      const name = p.dataset.name;
      S.tabs[tab].values[name] = p.value;
      // Si le paramètre est marqué « sauvegardé » pour cette cible, on met sa valeur à jour.
      const c = ctx(tab);
      const sv = savedMap(c.url);
      if (c.url && Object.prototype.hasOwnProperty.call(sv, name)) { sv[name] = p.value; writeSavedMap(c.url, sv); }
      refreshUrls();
      return;
    }
    const b = e.target.closest('.pm-body');
    if (b) {
      const tab = b.dataset.tab;
      const key = routeKey(S.route);
      S.tabs[tab].bodies[key] = b.value;
      updateBodyState(tab);
      clearTimeout(bodyTimer);
      bodyTimer = setTimeout(() => writeBody(ctx(tab).url, key, b.value), 500);
    }
  }

  function onEditorClick(e) {
    const tabBtn = e.target.closest('[data-pm-tab]');
    if (tabBtn) { S.tab = tabBtn.dataset.pmTab; renderEditor(); return; }
    const subBtn = e.target.closest('[data-pm-sub]');
    if (subBtn) { S.sub = subBtn.dataset.pmSub; renderEditor(); return; }

    const saveBtn = e.target.closest('[data-pm-save]');
    if (saveBtn && !saveBtn.disabled) {
      const tab = S.tab;
      const c = ctx(tab);
      const name = saveBtn.dataset.pmSave;
      const map = savedMap(c.url);
      const input = $('pmEditor').querySelector(`.pm-param[data-name="${CSS.escape(name)}"]`);
      let nowSaved;
      if (Object.prototype.hasOwnProperty.call(map, name)) { delete map[name]; nowSaved = false; }
      else { map[name] = input ? input.value : ''; nowSaved = true; }
      writeSavedMap(c.url, map);
      saveBtn.className = `w-7 h-7 rounded-md border flex items-center justify-center text-xs transition disabled:opacity-40 disabled:cursor-not-allowed ${nowSaved ? 'bg-indigo-600 border-indigo-400 text-white' : 'bg-slate-800 border-slate-600 text-slate-500 hover:text-indigo-300 hover:border-indigo-500'}`;
      saveBtn.title = saveTitle(nowSaved, c);
      return;
    }

    if (e.target.closest('[data-pm-copy]')) {
      S.tabs.B.values = Object.assign({}, S.tabs.A.values);
      S.tabs.B.bodies = Object.assign({}, S.tabs.A.bodies);
      S.tabs.B.override = null;
      S.tab = 'B';
      renderEditor(); refreshUrls();
      return;
    }

    if (e.target.closest('[data-pm-body-reset]')) {
      const tab = S.tab;
      const key = routeKey(S.route);
      S.tabs[tab].bodies[key] = S.route.bodyTemplate || '';
      writeBody(ctx(tab).url, key, S.route.bodyTemplate || '');
      renderEditor();
    }
  }

  // ── Envoi ─────────────────────────────────────────────────────────
  function updateSend() {
    const btn = $('pmSendBtn');
    if (!btn) return;
    const missing = [];
    if (!S.route) missing.push(T('pm.missRoute', 'une route'));
    if (!ctx('A').baseUrl) missing.push(T('pm.missTarget', 'une cible'));
    if (S.compare && !ctx('B').baseUrl) missing.push(T('pm.missTargetB', 'la cible B'));
    btn.disabled = S.busy || missing.length > 0;
    btn.title = missing.length
      ? T('idx.submitMissing', 'Il manque : {items}', { items: missing.join(', ') })
      : T('pm.sendTip', 'Envoyer la requête (Ctrl+Entrée)');
    const label = $('pmSendLabel');
    if (label) {
      label.removeAttribute('data-i18n');
      label.textContent = S.busy ? T('pm.sending', 'Envoi…')
        : S.compare ? T('pm.sendAB', 'Envoyer A + B') : T('pm.send', 'Envoyer');
    }
  }

  async function runTab(tab) {
    const t = S.tabs[tab];
    const r = S.route;
    const c = ctx(tab);
    const key = routeKey(r);
    const stamp = new Date();
    const setResp = (v) => { t.resps[key] = v; };   // rattaché à la route appelée, même si on change de route entre-temps
    if (!c.baseUrl) { setResp({ error: T('pm.noTarget', 'Aucune cible sélectionnée.'), ts: stamp }); return; }
    if (typeof cachedYamlContent === 'undefined' || !cachedYamlContent) { setResp({ error: T('pm.noYaml', 'Aucune spec YAML chargée.'), ts: stamp }); return; }
    if (!c.secret) { setResp({ error: T('sec.noSecret', "Aucun secret enregistré pour cette cible : définissez-le dans l'onglet Environnements."), ts: stamp }); return; }
    if (!overrideValid(tab)) {
      setResp({ error: T('pm.urlOutOfTarget', "L'URL doit commencer par la cible choisie : {base}", { base: c.baseUrl }), ts: stamp });
      return;
    }

    const { list, vars } = routeParams(r);
    const userParams = {};
    list.forEach((p) => { const v = valueOf(tab, p.name, defaultFor(p)); if (v !== '') userParams[p.name] = v; });
    vars.forEach((n) => { const v = valueOf(tab, n, ''); if (v !== '') userParams[n] = v; });

    const bodies = {};
    let sentBody;
    if (r.hasBody) {
      const b = getBody(tab);
      if (b.trim() !== '') { bodies[key] = b; sentBody = b; }
    }
    const overrides = {};
    if (t.override !== null && t.override.trim() !== '') overrides[key] = t.override.trim();

    const fd = new FormData();
    fd.set('spec', new Blob([cachedYamlContent], { type: 'application/x-yaml' }), 'spec.yaml');
    fd.set('targetUrl', c.url);
    fd.set('clientId', c.clientId);
    fd.set('clientSecret', c.secret);
    fd.set('scope', c.scope);
    fd.set('selectedRoutes', JSON.stringify([r]));
    fd.set('userParams', JSON.stringify(userParams));
    fd.set('requestBodies', JSON.stringify(bodies));
    fd.set('urlOverrides', JSON.stringify(overrides));

    const t0 = Date.now();
    try {
      const res = await fetch('/api/validate-batch', { method: 'POST', body: fd });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); }
      catch { throw new Error(T('idx.serverErrorLogs', 'Erreur serveur ({status}). Voir les logs dans /logs.', { status: res.status })); }
      if (!res.ok) throw new Error(data.error || data.details || T('idx.serverError', 'Erreur serveur'));
      const result = (data.results || [])[0];
      const duration = Date.now() - t0;
      setResp({ result, duration, ts: stamp });
      if (window._consoleLog && result) {
        window._consoleLog({
          type: result.valid ? 'BATCH' : 'ERROR',
          route: { method: r.method, path: r.path },
          status: result.statusCode, responseBody: result.responseBody, requestUrl: result.requestUrl,
          requestBody: sentBody, duration, error: result.valid ? null : (result.errors && result.errors[0]) || null,
        });
      }
    } catch (err) {
      setResp({ error: err.message, duration: Date.now() - t0, ts: stamp });
      if (window._consoleLog) window._consoleLog({ type: 'ERROR', route: { method: r.method, path: r.path }, error: err.message, duration: Date.now() - t0 });
    }
  }

  async function send() {
    if (S.busy || !S.route) return;
    const tabs = tabsInUse();
    if (!ctx('A').baseUrl || (S.compare && !ctx('B').baseUrl)) { updateSend(); return; }
    S.busy = true;
    const sentKey = routeKey(S.route);
    tabs.forEach((tab) => { S.tabs[tab].resps[sentKey] = { pending: true }; });
    updateSend(); renderResponses();
    // Mémoriser la cible A (+ secret chiffré si la case est cochée), comme l'ancienne vue.
    try { if (typeof saveTargetConfig === 'function') saveTargetConfig(targetUrlInput.value, clientIdInput.value, scopeInput.value); } catch { /* ignore */ }
    await Promise.all(tabs.map(runTab));
    S.busy = false;
    updateSend(); renderResponses();
  }

  // ── Réponses ──────────────────────────────────────────────────────
  function statusChip(code) {
    const cls = !code ? 'bg-slate-800 text-slate-400 border-slate-600'
      : code < 300 ? 'bg-emerald-950 text-emerald-300 border-emerald-800'
        : code < 400 ? 'bg-amber-950 text-amber-300 border-amber-800'
          : 'bg-rose-950 text-rose-300 border-rose-800';
    return `<span class="px-2 py-0.5 rounded border font-mono text-xs font-bold ${cls}">${code ? 'HTTP ' + code : 'N/A'}</span>`;
  }

  function pretty(v) {
    if (v === undefined || v === null || v === '') return T('pm.emptyBody', '// Corps vide');
    try { return typeof v === 'string' ? v : JSON.stringify(v, null, 2); } catch { return String(v); }
  }

  function issuesHtml(result) {
    const groups = [
      [result.errors, 'text-rose-300', 'fa-circle-xmark'],
      [result.warnings, 'text-amber-300', 'fa-triangle-exclamation'],
      [result.nullables, 'text-cyan-300', 'fa-slash'],
      [result.undocumented, 'text-violet-300', 'fa-circle-plus'],
      [result.notImplemented, 'text-slate-400', 'fa-eye-slash'],
    ];
    const items = groups.map(([arr, color, icon]) => (arr || []).map((m) => `<li class="${color}"><i class="fa-solid ${icon} mr-1"></i>${esc(m)}</li>`).join('')).join('');
    return items
      ? `<ul class="list-none space-y-1 text-[11px] font-mono break-words p-3">${items}</ul>`
      : `<div class="p-3 text-xs text-emerald-400 italic"><i class="fa-solid fa-check mr-1"></i>${esc(T('pm.noIssues', 'Aucun écart détecté.'))}</div>`;
  }

  function issuesCount(result) {
    return ['errors', 'warnings', 'nullables', 'undocumented', 'notImplemented']
      .reduce((n, k) => n + ((result[k] || []).length), 0);
  }

  // ── Réponse corrigée : schéma attendu rempli avec de « vraies » valeurs ─────────
  // On parcourt le schéma en parallèle de la réponse réellement reçue : une valeur reçue conforme
  // est reprise telle quelle, une valeur absente ou non conforme est remplacée par une valeur
  // plausible (example, default, enum, format, borne minimale, sinon valeur type).
  const SAMPLE_MAX_DEPTH = 12;
  const FORMAT_RE = {
    'date-time': /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/,
    date: /^\d{4}-\d{2}-\d{2}$/,
    uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/,
    uri: /^[a-z][a-z0-9+.-]*:\/\/\S+$/i,
  };
  const FORMAT_SAMPLE = {
    'date-time': '2026-12-15T10:00:00Z', date: '2026-12-15', time: '10:00:00', uuid: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
    email: 'exemple@exemple.fr', uri: 'https://exemple.fr', url: 'https://exemple.fr', hostname: 'exemple.fr', ipv4: '192.168.0.1',
  };

  function mergeAllOf(schema) {
    const out = Object.assign({}, schema); delete out.allOf;
    for (const part of schema.allOf) {
      const s = part && Array.isArray(part.allOf) ? mergeAllOf(part) : part;
      if (!s || typeof s !== 'object') continue;
      for (const [k, v] of Object.entries(s)) {
        if (k === 'properties') out.properties = Object.assign({}, out.properties, v);
        else if (k === 'required') out.required = [...(out.required || []), ...v];
        else if (out[k] === undefined) out[k] = v;
      }
    }
    return out;
  }

  function validStringFor(schema, v) {
    if (typeof v !== 'string') return false;
    if (Array.isArray(schema.enum)) return schema.enum.includes(v);
    if (schema.minLength !== undefined && v.length < schema.minLength) return false;
    if (schema.maxLength !== undefined && v.length > schema.maxLength) return false;
    if (schema.format && FORMAT_RE[schema.format] && !FORMAT_RE[schema.format].test(v)) return false;
    if (schema.pattern) { try { if (!new RegExp(schema.pattern).test(v)) return false; } catch { /* motif non supporté : ignoré */ } }
    return true;
  }

  function sampleString(schema, name) {
    if (schema.example !== undefined) return String(schema.example);
    if (schema.default !== undefined) return String(schema.default);
    if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
    if (schema.format && FORMAT_SAMPLE[schema.format]) return FORMAT_SAMPLE[schema.format];
    let s = name ? `exemple_${name}` : 'exemple';
    if (schema.minLength !== undefined) while (s.length < schema.minLength) s += 'x';
    if (schema.maxLength !== undefined && s.length > schema.maxLength) s = s.slice(0, schema.maxLength);
    return s;
  }

  function sampleNumber(schema, integer) {
    let n = schema.example !== undefined ? Number(schema.example) : schema.default !== undefined ? Number(schema.default)
      : Array.isArray(schema.enum) && schema.enum.length ? Number(schema.enum[0])
        : schema.minimum !== undefined ? Number(schema.minimum) : 1;
    if (!isFinite(n)) n = 1;
    if (schema.exclusiveMinimum === true && n === schema.minimum) n += 1;
    if (typeof schema.exclusiveMinimum === 'number' && n <= schema.exclusiveMinimum) n = schema.exclusiveMinimum + 1;
    if (schema.maximum !== undefined && n > schema.maximum) n = schema.maximum;
    return integer ? Math.round(n) : n;
  }

  function sampleFromSchema(schema, actual, name, depth) {
    depth = depth || 0;
    if (!schema || typeof schema !== 'object' || depth > SAMPLE_MAX_DEPTH) return actual !== undefined ? actual : null;
    if (Array.isArray(schema.allOf)) schema = mergeAllOf(schema);
    const options = schema.oneOf || schema.anyOf;
    if (Array.isArray(options) && options.length) {
      const base = Object.assign({}, schema); delete base.oneOf; delete base.anyOf;
      const fits = (o) => {   // option dont le type correspond à la valeur reçue
        const t = o && (Array.isArray(o.type) ? o.type : [o.type]);
        if (actual === undefined || actual === null || !t) return false;
        const k = Array.isArray(actual) ? 'array' : typeof actual;
        return t.includes(k) || (k === 'number' && t.includes('integer'));
      };
      const pick = options.find(fits) || options[0];
      return sampleFromSchema(Object.assign(base, pick), actual, name, depth + 1);
    }
    let type = Array.isArray(schema.type) ? schema.type.find((x) => x !== 'null') : schema.type;
    const nullable = schema.nullable === true || (Array.isArray(schema.type) && schema.type.includes('null'));
    if (actual === null && nullable) return null;
    if (!type) type = schema.properties ? 'object' : schema.items ? 'array' : Array.isArray(schema.enum) ? typeof schema.enum[0] : undefined;
    if (actual === undefined && schema.example !== undefined && (type === 'object' || type === 'array')) return schema.example;

    if (type === 'object') {
      const props = schema.properties || {};
      const act = actual && typeof actual === 'object' && !Array.isArray(actual) ? actual : undefined;
      const out = {};
      for (const [k, sub] of Object.entries(props)) out[k] = sampleFromSchema(sub, act ? act[k] : undefined, k, depth + 1);
      const ap = schema.additionalProperties;
      if (!Object.keys(props).length) {
        if (ap && typeof ap === 'object') {   // dictionnaire : on reprend jusqu'à 3 entrées reçues
          const entries = act ? Object.entries(act).slice(0, 3) : [];
          if (entries.length) entries.forEach(([k, v]) => { out[k] = sampleFromSchema(ap, v, k, depth + 1); });
          else out.exemple = sampleFromSchema(ap, undefined, 'exemple', depth + 1);
        } else if (act) return act;   // objet libre : la valeur reçue fait foi
      }
      return out;
    }
    if (type === 'array') {
      const items = schema.items || {};
      const src = Array.isArray(actual) && actual.length ? actual.slice(0, 3) : [undefined];
      let arr = src.map((v) => sampleFromSchema(items, v, name, depth + 1));
      if (schema.minItems !== undefined) while (arr.length < schema.minItems) arr.push(sampleFromSchema(items, undefined, name, depth + 1));
      return arr;
    }
    if (type === 'string') {
      if (validStringFor(schema, actual)) return actual;
      if (typeof actual === 'number' && validStringFor(schema, String(actual))) return String(actual);
      return sampleString(schema, name);
    }
    if (type === 'integer' || type === 'number') {
      let v = actual;
      if (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v))) v = Number(v);   // "12" reçu pour un nombre : on convertit
      const ok = typeof v === 'number' && isFinite(v) && (type === 'number' || Number.isInteger(v))
        && (schema.minimum === undefined || v >= schema.minimum) && (schema.maximum === undefined || v <= schema.maximum)
        && (!Array.isArray(schema.enum) || schema.enum.includes(v));
      return ok ? v : sampleNumber(schema, type === 'integer');
    }
    if (type === 'boolean') {
      if (typeof actual === 'boolean') return actual;
      if (actual === 'true' || actual === 'false') return actual === 'true';
      return schema.example !== undefined ? !!schema.example : schema.default !== undefined ? !!schema.default : true;
    }
    if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum.includes(actual) ? actual : schema.enum[0];
    return actual !== undefined ? actual : (schema.example !== undefined ? schema.example : null);
  }

  function sampleText(r) {
    if (!r || !r.expectedSchema) return T('pm.noSchema', '// Aucun schéma défini dans le YAML pour ce code HTTP');
    try { return JSON.stringify(sampleFromSchema(r.expectedSchema, r.responseBody, '', 0), null, 2); } catch (err) { return `// ${err.message}`; }
  }
  function respCard(tab) {
    const t = S.tabs[tab];
    const resp = getResp(tab);
    const title = S.compare ? `<span class="text-[11px] font-bold px-2 py-0.5 rounded-md border ${TAB_CHIP[tab]}">${tab}</span>` : '';
    let inner;
    if (!resp) {
      inner = `<div class="px-4 py-6 text-xs text-slate-500 italic">${esc(T('pm.noResp', 'Aucune réponse pour le moment. Envoyez la requête (Ctrl+Entrée).'))}</div>`;
    } else if (resp.pending) {
      inner = `<div class="px-4 py-6 text-xs text-slate-400"><i class="fa-solid fa-spinner fa-spin mr-2"></i>${esc(T('pm.pending', 'En cours…'))}</div>`;
    } else if (resp.error) {
      inner = `<div class="px-4 py-4 text-xs text-rose-300 bg-rose-950/30 break-words"><i class="fa-solid fa-triangle-exclamation mr-2"></i>${esc(resp.error)}</div>`;
    } else {
      const r = resp.result || {};
      let cat = typeof getResultCategory === 'function' ? getResultCategory(r) : 'SUCCESS';
      const [ck, cf, cc] = CATEGORY[cat] || CATEGORY.SUCCESS;
      const n = issuesCount(r);
      const view = t.respView;
      const tabBtn = (v, label, extra) => `<button type="button" data-pm-rview="${v}" data-tab="${tab}" class="py-1.5 border-b-2 transition ${view === v ? 'border-amber-500 text-amber-300 font-semibold' : 'border-transparent text-slate-400 hover:text-slate-200'}">${esc(label)}${extra || ''}</button>`;
      let content;
      if (view === 'issues') content = issuesHtml(r);
      else if (view === 'schema') content = `<pre class="p-3 font-mono text-[11px] text-indigo-300 overflow-auto max-h-[28rem] whitespace-pre-wrap break-all">${esc(r.expectedSchema ? JSON.stringify(r.expectedSchema, null, 2) : T('pm.noSchema', '// Aucun schéma défini dans le YAML pour ce code HTTP'))}</pre>`;
      else if (view === 'sample') content = `<div class="px-4 pt-2 text-[10px] text-slate-500">${esc(T('pm.sampleHint', 'Schéma attendu rempli de valeurs réelles : les valeurs reçues conformes sont reprises, les autres sont corrigées.'))}</div><pre class="p-3 font-mono text-[11px] text-emerald-300 overflow-auto max-h-[28rem] whitespace-pre-wrap break-all">${esc(sampleText(r))}</pre>`;
      else content = `<pre class="p-3 font-mono text-[11px] text-sky-300 overflow-auto max-h-[28rem] whitespace-pre-wrap break-all">${esc(pretty(r.responseBody !== undefined ? r.responseBody : r.data))}</pre>`;
      inner = `
        <div class="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-slate-700/60">
          ${statusChip(r.statusCode)}
          <span class="px-2 py-0.5 rounded border text-[10px] font-bold ${cc}">${esc(T(ck, cf))}</span>
          ${resp.duration !== undefined ? `<span class="text-[11px] text-slate-400 font-mono">${resp.duration} ms</span>` : ''}
          <span class="text-[10px] text-slate-500 font-mono truncate flex-1 min-w-0" title="${esc(r.requestUrl || '')}">${esc(r.requestUrl || '')}</span>
          <button type="button" data-pm-copyresp="${tab}" class="text-[10px] px-2 py-0.5 rounded border border-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-300 transition"><i class="fa-regular fa-copy mr-1"></i>${esc(T('pm.copy', 'Copier'))}</button>
        </div>
        <div class="flex items-center gap-4 px-4 border-b border-slate-700/60 text-xs">
          ${tabBtn('body', T('pm.rBody', 'Réponse'))}
          ${tabBtn('issues', T('pm.rIssues', 'Écarts'), ` <span class="text-[10px] ${n ? 'text-rose-400' : 'text-slate-500'}">${n}</span>`)}
          ${tabBtn('schema', T('pm.rSchema', 'Schéma attendu'))}
          ${tabBtn('sample', T('pm.rSample', 'Réponse corrigée'))}
        </div>${content}`;
    }
    return `<div class="bg-slate-800/80 border border-slate-700/80 rounded-xl overflow-hidden min-w-0">
      <div class="flex items-center gap-2 px-4 py-2 bg-slate-900/60 border-b border-slate-700/80 text-xs font-semibold text-slate-300">
        <i class="fa-solid fa-arrow-down-short-wide text-sky-400"></i>${esc(T('pm.response', 'Réponse'))} ${title}</div>${inner}</div>`;
  }

  function renderResponses() {
    const el = $('pmResponses');
    if (!el) return;
    if (!S.route) { el.innerHTML = ''; return; }
    let html = `<div class="grid gap-3 ${S.compare ? 'grid-cols-1 xl:grid-cols-2' : 'grid-cols-1'}">${tabsInUse().map(respCard).join('')}</div>`;
    if (S.compare) html += diffCard();
    el.innerHTML = html;
  }

  function onResponseClick(e) {
    const v = e.target.closest('[data-pm-rview]');
    if (v) { S.tabs[v.dataset.tab].respView = v.dataset.pmRview; renderResponses(); return; }
    const c = e.target.closest('[data-pm-copyresp]');
    if (c) {
      const resp = getResp(c.dataset.pmCopyresp);
      const rv = S.tabs[c.dataset.pmCopyresp].respView;
      const body = resp && resp.result ? (rv === 'sample' ? sampleText(resp.result) : rv === 'schema' ? (resp.result.expectedSchema ? JSON.stringify(resp.result.expectedSchema, null, 2) : '') : pretty(resp.result.responseBody)) : '';
      if (navigator.clipboard) navigator.clipboard.writeText(body).catch(() => {});
    }
  }

  // ── Diff A ↔ B ────────────────────────────────────────────────────
  function kind(v) { return v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v; }

  function diffJson(a, b, path, out, structOnly) {
    if (out.length >= MAX_DIFF) return;
    const ka = kind(a); const kb = kind(b);
    if (ka !== kb) { out.push({ path, type: 'changed', a, b }); return; }
    if (ka === 'object') {
      const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)]));
      for (const k of keys) {
        const p = `${path}.${k}`;
        if (!(k in b)) out.push({ path: p, type: 'onlyA', a: a[k] });
        else if (!(k in a)) out.push({ path: p, type: 'onlyB', b: b[k] });
        else diffJson(a[k], b[k], p, out, structOnly);
        if (out.length >= MAX_DIFF) return;
      }
    } else if (ka === 'array') {
      const n = Math.max(a.length, b.length);
      for (let i = 0; i < n; i++) {
        const p = `${path}[${i}]`;
        if (i >= b.length) out.push({ path: p, type: 'onlyA', a: a[i] });
        else if (i >= a.length) out.push({ path: p, type: 'onlyB', b: b[i] });
        else diffJson(a[i], b[i], p, out, structOnly);
        if (out.length >= MAX_DIFF) return;
      }
    } else if (!structOnly && a !== b) {
      out.push({ path, type: 'changed', a, b });
    }
  }

  function short(v) {
    let s;
    try { s = JSON.stringify(v); } catch { s = String(v); }
    if (s === undefined) s = '—';
    return s.length > 140 ? s.slice(0, 140) + '…' : s;
  }

  function diffCard() {
    const ra = getResp('A'); const rb = getResp('B');
    const ready = (x) => x && x.result;
    let body;
    if (!ready(ra) || !ready(rb)) {
      body = `<div class="px-4 py-4 text-xs text-slate-500 italic">${esc(T('pm.diffWait', 'Envoyez la requête sur A et B pour voir les différences.'))}</div>`;
    } else {
      const a = ra.result; const b = rb.result;
      const out = [];
      diffJson(a.responseBody === undefined ? null : a.responseBody, b.responseBody === undefined ? null : b.responseBody, '$', out, S.diffStruct);
      const statusDiff = a.statusCode !== b.statusCode;
      const catA = typeof getResultCategory === 'function' ? getResultCategory(a) : '';
      const catB = typeof getResultCategory === 'function' ? getResultCategory(b) : '';
      const label = { onlyA: [T('pm.diffOnlyA', 'Seulement dans A'), 'text-indigo-300 bg-indigo-950/50 border-indigo-800'], onlyB: [T('pm.diffOnlyB', 'Seulement dans B'), 'text-fuchsia-300 bg-fuchsia-950/50 border-fuchsia-800'], changed: [T('pm.diffChanged', 'Différent'), 'text-amber-300 bg-amber-950/50 border-amber-800'] };
      const rows = out.map((d) => {
        const [lab, cls] = label[d.type];
        const val = d.type === 'changed'
          ? `<span class="text-indigo-300">A</span> ${esc(short(d.a))} <span class="text-slate-600 mx-1">→</span> <span class="text-fuchsia-300">B</span> ${esc(short(d.b))}`
          : d.type === 'onlyA' ? `<span class="text-indigo-300">A</span> ${esc(short(d.a))}` : `<span class="text-fuchsia-300">B</span> ${esc(short(d.b))}`;
        return `<div class="flex items-start gap-2 px-4 py-1 border-b border-slate-800/70 font-mono text-[11px]">
          <span class="text-[9px] font-bold px-1.5 py-0.5 rounded border flex-shrink-0 whitespace-nowrap ${cls}">${esc(lab)}</span>
          <span class="text-slate-300 break-all"><span class="text-slate-100">${esc(d.path)}</span> <span class="text-slate-400">${val}</span></span></div>`;
      }).join('');
      body = `
        <div class="flex flex-wrap items-center gap-3 px-4 py-2 border-b border-slate-700/60 text-xs">
          <span class="${statusDiff ? 'text-amber-300' : 'text-emerald-400'}">${statusDiff ? '≠' : '='} HTTP ${a.statusCode || 'N/A'} / ${b.statusCode || 'N/A'}</span>
          <span class="${catA !== catB ? 'text-amber-300' : 'text-emerald-400'}">${catA !== catB ? '≠' : '='} ${esc(T(...(CATEGORY[catA] || CATEGORY.SUCCESS).slice(0, 2)))} / ${esc(T(...(CATEGORY[catB] || CATEGORY.SUCCESS).slice(0, 2)))}</span>
          <span class="${out.length ? 'text-amber-300' : 'text-emerald-400'}">${out.length ? out.length + (out.length >= MAX_DIFF ? '+' : '') + ' ' + esc(T('pm.diffCount', 'différence(s) dans le corps')) : esc(T('pm.diffNone', 'Aucune différence dans le corps.'))}</span>
        </div>${rows ? `<div class="max-h-[26rem] overflow-auto">${rows}</div>` : ''}`;
    }
    return `<div class="mt-3 bg-slate-800/80 border border-slate-700/80 rounded-xl overflow-hidden">
      <div class="flex items-center gap-3 px-4 py-2 bg-slate-900/60 border-b border-slate-700/80 text-xs font-semibold text-slate-300">
        <i class="fa-solid fa-code-compare text-amber-400"></i>${esc(T('pm.diffTitle', 'Différences A ↔ B'))}
        <label class="ml-auto flex items-center gap-1.5 text-[11px] font-normal text-slate-400 cursor-pointer">
          <input type="checkbox" id="pmDiffStruct" class="accent-amber-500 h-3 w-3" ${S.diffStruct ? 'checked' : ''}>${esc(T('pm.diffStruct', 'Structure seule (ignorer les valeurs)'))}</label>
      </div>${body}</div>`;
  }

  // ── Cible B ───────────────────────────────────────────────────────
  function applyEnvColorB() {
    const wrap = $('targetWrapB'); const icon = $('targetWrapBIcon');
    if (!wrap) return;
    const has = !!$('targetSelectB').value;
    const env = ctx('B').env;
    Object.values(ENV_BORDER).concat('border-slate-700').forEach((c) => wrap.classList.remove(c));
    Object.values(ENV_ICON).concat('text-slate-400').forEach((c) => icon.classList.remove(c));
    wrap.classList.add(has ? (ENV_BORDER[env] || 'border-slate-700') : 'border-slate-700');
    icon.classList.add(has ? (ENV_ICON[env] || 'text-slate-400') : 'text-slate-400');
  }

  function renderTargetSelectB() {
    const sel = $('targetSelectB');
    if (!sel) return;
    const list = allowedTargets();
    const prev = sel.value;
    sel.innerHTML = `<option value="">${esc(T('sec2.targetPh', '-- Choisir une cible --'))}</option>` +
      list.map((x) => `<option value="${esc(x.id)}">[${esc((x.env || '').toUpperCase())}] ${esc(x.label)}</option>`).join('');
    let want = prev;
    if (!want) { try { want = localStorage.getItem(LS_TARGET_B) || ''; } catch { want = ''; } }
    if (want && list.some((x) => x.id === want)) sel.value = want;
    applyEnvColorB();
  }

  async function restoreSecretB() {
    const sec = $('clientSecretB');
    sec.value = '';
    const c = ctx('B');
    if (!c.url) return;
    try {
      if (window.SecretStore) {
        const dec = await window.SecretStore.get(window.SecretStore.targetKey(c.url, c.clientId));
        if (dec) sec.value = dec;
      }
    } catch { /* ignore */ }
    updateSecretStatusB(c);
  }

  // Voyant d'état du secret de la cible B (le secret se saisit dans l'onglet Environnements).
  function updateSecretStatusB(c) {
    const el = $('secretStatusB');
    if (!el) return;
    const ok = !!$('clientSecretB').value;
    el.classList.toggle('hidden', !c.url);
    el.className = el.className.replace(/\b(text-emerald-\d+|text-amber-\d+|text-slate-400)\b/g, '').replace(/\s+/g, ' ').trim() + (ok ? ' text-emerald-400' : ' text-amber-400');
    const txt = $('secretStatusBText');
    if (txt) txt.textContent = ok ? T('hdr.secretOk', 'Secret enregistré') : T('hdr.secretMissing', 'Secret manquant');
    el.title = ok ? T('hdr.secretOkTip', 'Secret relu du stockage sécurisé') : T('hdr.secretMissingTip', "Aucun secret enregistré : définissez-le dans l'onglet Environnements");
  }

  async function onTargetBChange() {
    try { localStorage.setItem(LS_TARGET_B, $('targetSelectB').value); } catch { /* ignore */ }
    S.tabs.B.override = null;
    applyEnvColorB();
    await restoreSecretB();
    renderEditor(); refreshUrls(); updateSend();
  }

  // ── Mode comparatif ───────────────────────────────────────────────
  function setCompare(on) {
    S.compare = !!on;
    try { localStorage.setItem(LS_COMPARE, S.compare ? '1' : '0'); } catch { /* ignore */ }
    if (!S.compare) S.tab = 'A';
    applyCompareChrome();
    if (S.compare) { renderTargetSelectB(); restoreSecretB(); }
    renderAll();
  }

  function applyCompareChrome() {
    const on = S.active && S.compare;
    $('pmCompareRow').classList.toggle('hidden', !on);
    $('pmBadgeA').classList.toggle('hidden', !on);
    const btn = $('pmCompareBtn');
    btn.classList.toggle('bg-amber-600', S.compare);
    btn.classList.toggle('text-slate-900', S.compare);
    btn.classList.toggle('border-amber-500', S.compare);
    btn.classList.toggle('bg-slate-900/80', !S.compare);
    btn.classList.toggle('text-slate-300', !S.compare);
    btn.classList.toggle('border-slate-700', !S.compare);
  }

  // ── Rendu global et API publique ──────────────────────────────────
  function renderAll() {
    if (!S.built) return;
    applyStaticTexts();
    renderSidebar();
    renderUrlBars();
    renderEditor();
    renderResponses();
    updateSend();
  }

  function restoreRoute() {
    const routes = Array.isArray(detectedRoutes) ? detectedRoutes : [];
    const usable = routes.filter(routeAllowed);
    let wantKey = S.route ? routeKey(S.route) : null;
    if (!wantKey) { try { wantKey = localStorage.getItem(LS_LAST_ROUTE); } catch { wantKey = null; } }
    const found = wantKey ? usable.find((r) => routeKey(r) === wantKey) : null;
    S.route = found || null;
    if (S.route) S.open.add(S.route.tag || '—');
  }

  window.PM = {
    setActive(on) {
      S.active = !!on;
      buildShell();
      $('pmRoot').classList.toggle('hidden', !S.active);
      $('pmHeaderTools').classList.toggle('hidden', !S.active);
      applyCompareChrome();
      if (S.active) {
        renderTargetSelectB();
        if (S.compare) restoreSecretB();
        restoreRoute();
        renderAll();
      }
    },
    onRoutesChanged() {
      if (!S.built) return;
      restoreRoute();
      renderAll();
    },
    onTargetChanged() {
      if (!S.built) return;
      renderTargetSelectB();
      if (S.active) { renderEditor(); refreshUrls(); updateSend(); }
    },
  };

  document.addEventListener('i18n:ready', () => { if (S.built && S.active) renderAll(); });
  document.addEventListener('i18n:changed', () => { if (S.built && S.active) renderAll(); });

  // Construction immédiate (la vue reste masquée tant que le mode Manuel n'est pas actif).
  buildShell();
  applyCompareChrome();
})();
