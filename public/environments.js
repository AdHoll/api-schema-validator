/* ════════════════════════════════════════════════════════════════════
 * Onglet « Environnements » : toutes les cibles (URL, Client ID, scope) et leurs secrets.
 *
 *  - Les secrets sont masqués ; les afficher, les copier ou les modifier exige d'avoir déverrouillé
 *    l'accès avec le mot de passe de son profil (valable 8 h, voir Auth.unlockSecrets). Une fois
 *    déverrouillé, aucune ressaisie à chaque affichage, y compris en production.
 *  - Un profil ne voit que les environnements qui lui sont autorisés.
 *  - Ajouter / modifier / supprimer une cible : administrateurs (production : super admin seulement,
 *    comme avant dans la page Administration). Définir un secret : tout profil déverrouillé.
 *  - Historique : champs (ancienne → nouvelle valeur) et événements sur les secrets, sans jamais
 *    enregistrer leur valeur. Date de dernière modification de l'entrée dans le tableau.
 * ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const A = window.Auth;
  const S = window.SecretStore;
  const H = window.EnvAudit;
  const UI = window.SecretUI;
  const T = (k, f, v) => (typeof tr === 'function' ? tr(k, f, v) : f);
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const $ = (id) => document.getElementById(id);

  const ENV_ORDER = { dev: 0, preprod: 1, prod: 2 };
  const ENV_BADGE = {
    dev: 'bg-emerald-950 border-emerald-700 text-emerald-300',
    preprod: 'bg-amber-950 border-amber-700 text-amber-300',
    prod: 'bg-rose-950 border-rose-700 text-rose-300',
  };
  const ENV_LABEL = { dev: ['sec2.envDev', 'Développement'], preprod: ['sec2.envPreprod', 'Pré-production'], prod: ['sec2.envProd', 'Production'] };
  const REVEAL_MS = 30000;          // un secret affiché se remasque tout seul
  const REVEAL_LOG_GAP_MS = 60000;  // une seule entrée d'historique « affiché » par cible et par minute

  const INPUT = 'w-full bg-slate-800 border border-slate-700 rounded-md px-2.5 py-1.5 text-xs font-mono text-slate-100 placeholder-slate-600 focus:outline-none focus:border-indigo-500';
  const ICON_BTN = 'w-7 h-7 rounded-md border border-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition text-[11px] inline-flex items-center justify-center';

  const st = {
    env: 'all', q: '', hist: '',
    present: {},          // targetId -> un secret est enregistré
    shown: {},            // targetId -> { value, timer }
    editing: null,        // targetId dont le secret est en cours de saisie
    backend: '', lastReveal: {},
  };

  // ── Utilitaires ───────────────────────────────────────────────────
  const keyOf = (t) => S.targetKey(t.url, t.clientId);
  const fmtDate = (iso) => { try { return new Date(iso).toLocaleString(); } catch { return iso || ''; } };
  const profileLabel = (p) => ({ superadmin: T('prof.superadmin', 'Super admin'), subadmin: T('prof.subadmin', 'Sous admin'), dev: T('prof.dev', 'Développeur'), qa: T('prof.qa', 'QA'), support: T('prof.support', 'Support') }[p] || p || '—');
  const envLabel = (e) => (ENV_LABEL[e] ? T(...ENV_LABEL[e]) : e);
  const unlocked = () => A.secretsRemainingMs() > 0;
  // Structure d'une cible : administrateurs ; production : super admin seulement.
  const canStructure = (t) => A.isAdmin() && (!t || t.env !== 'prod' || A.isSuperadmin());

  function toast(msg, bad) {
    const el = document.createElement('div');
    el.className = `fixed bottom-5 right-5 z-[99] px-4 py-2 rounded-lg text-xs shadow-lg border ${bad ? 'bg-rose-950 border-rose-700 text-rose-200' : 'bg-slate-800 border-slate-600 text-slate-100'}`;
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }

  function confirmBox(message) {
    return new Promise((resolve) => {
      let done = false;
      const fin = (v, api) => { if (done) return; done = true; api.close(); resolve(v); };
      UI.modal({
        title: T('common.confirm', 'Confirmation'), icon: 'fa-solid fa-triangle-exclamation',
        body: `<p>${esc(message)}</p>`,
        buttons: [
          { label: T('common.no', 'Non'), onClick: (api) => fin(false, api) },
          { label: T('common.yes', 'Oui'), primary: true, onClick: (api) => fin(true, api) },
        ],
      });
    });
  }

  // ── Données affichées ─────────────────────────────────────────────
  function allowedTargets() {
    let list = A.getTargets();
    const allowed = A.allowedList ? A.allowedList('environments') : null;   // null = pas de restriction
    if (Array.isArray(allowed)) list = list.filter((t) => allowed.includes(t.env));
    return list;
  }

  function visibleTargets() {
    const q = st.q.trim().toLowerCase();
    return allowedTargets()
      .filter((t) => st.env === 'all' || t.env === st.env)
      .filter((t) => !q || `${t.label} ${t.url} ${t.clientId} ${t.scope} ${t.env}`.toLowerCase().includes(q))
      .sort((a, b) => (ENV_ORDER[a.env] ?? 9) - (ENV_ORDER[b.env] ?? 9) || String(a.label).localeCompare(String(b.label)));
  }

  async function refreshPresence() {
    const entries = await Promise.all(allowedTargets().map(async (t) => [t.id, await S.has(keyOf(t))]));
    st.present = Object.fromEntries(entries);
    st.backend = await S.backend();
  }

  // ── Bandeau de verrouillage ───────────────────────────────────────
  function renderBanner() {
    const el = $('envBanner');
    const profile = A.getCurrentProfile();
    const rem = A.secretsRemainingMs();
    let html;
    if (rem > 0) {
      const h = Math.floor(rem / 3600000); const m = Math.floor((rem % 3600000) / 60000);
      html = `<div class="flex flex-wrap items-center gap-3 bg-emerald-950/40 border border-emerald-800 rounded-xl px-4 py-3 text-xs text-emerald-200">
        <i class="fa-solid fa-lock-open"></i>
        <span>${esc(T('env.unlocked', 'Secrets déverrouillés pour {profile} — expire dans {h} h {m} min.', { profile: profileLabel(profile), h, m }))}</span>
        <button type="button" data-act="lock" class="ml-auto px-3 py-1 rounded-lg border border-emerald-700 hover:bg-emerald-900 transition font-semibold">${esc(T('env.lock', 'Verrouiller'))}</button></div>`;
    } else if (profile && A.hasPassword(profile)) {
      html = `<div class="flex flex-wrap items-center gap-3 bg-amber-950/30 border border-amber-800 rounded-xl px-4 py-3 text-xs text-amber-200">
        <i class="fa-solid fa-lock"></i>
        <span>${esc(T('env.locked', 'Secrets verrouillés. Saisissez le mot de passe de votre profil pour les afficher ou les modifier (accès valable 8 h).'))}</span>
        <button type="button" data-act="unlock" class="ml-auto px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-slate-900 transition font-semibold">${esc(T('env.unlock', 'Déverrouiller'))}</button></div>`;
    } else {
      html = `<div class="flex items-center gap-3 bg-rose-950/30 border border-rose-800 rounded-xl px-4 py-3 text-xs text-rose-200">
        <i class="fa-solid fa-triangle-exclamation"></i>
        <span>${esc(T('env.noPwd', "Votre profil n'a pas de mot de passe : demandez à un super admin d'en définir un pour accéder aux secrets."))}</span></div>`;
    }
    if (st.backend === 'legacy') {
      html += `<div class="mt-2 flex items-center gap-2 text-[11px] text-amber-300 px-1"><i class="fa-solid fa-circle-info"></i>${esc(T('env.legacy', "Hors application de bureau, les secrets ne sont protégés que par une obfuscation locale (pas de chiffrement Windows)."))}</div>`;
    }
    el.innerHTML = html;
  }

  // ── Filtres ───────────────────────────────────────────────────────
  function renderFilters() {
    const envs = ['all', ...['dev', 'preprod', 'prod'].filter((e) => allowedTargets().some((t) => t.env === e))];
    $('envFilters').innerHTML = envs.map((e) => {
      const on = st.env === e;
      const label = e === 'all' ? T('env.all', 'Tous') : envLabel(e);
      return `<button type="button" data-env="${e}" class="px-3 py-1 rounded-lg border text-xs font-semibold transition ${on ? 'bg-indigo-600 text-white border-indigo-500' : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'}">${esc(label)}</button>`;
    }).join('');
    $('envAddBtn').classList.toggle('hidden', !A.isAdmin());
    $('envSearch').placeholder = T('env.search', 'Rechercher une cible…');
  }

  // ── Tableau ───────────────────────────────────────────────────────
  function secretCell(t) {
    const present = !!st.present[t.id];
    if (!unlocked()) {
      return present
        ? `<span class="inline-flex items-center gap-1.5 text-slate-400"><i class="fa-solid fa-lock text-[10px]"></i>${esc(T('env.defined', 'défini'))}</span>`
        : `<span class="text-slate-600">— ${esc(T('env.notDefined', 'non défini'))} —</span>`;
    }
    if (st.editing === t.id) {
      return `<div class="flex items-center gap-1.5 min-w-[18rem]">
        <input data-secret-input="${esc(t.id)}" type="password" autocomplete="new-password" class="${INPUT}" placeholder="${esc(T('env.newSecret', 'Nouveau secret'))}">
        <button type="button" data-act="toggleinput" data-id="${esc(t.id)}" class="${ICON_BTN}" title="${esc(T('env.showHide', 'Afficher / masquer'))}"><i class="fa-regular fa-eye"></i></button>
        <button type="button" data-act="savesecret" data-id="${esc(t.id)}" class="px-2.5 h-7 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-[11px]">${esc(T('env.save', 'Enregistrer'))}</button>
        <button type="button" data-act="cancelsecret" class="${ICON_BTN}" title="${esc(T('common.cancel', 'Annuler'))}"><i class="fa-solid fa-xmark"></i></button>
        ${present ? `<button type="button" data-act="delsecret" data-id="${esc(t.id)}" class="${ICON_BTN} hover:!bg-rose-700" title="${esc(T('env.delSecret', 'Supprimer le secret'))}"><i class="fa-solid fa-trash-can"></i></button>` : ''}</div>`;
    }
    if (!present) {
      return `<button type="button" data-act="editsecret" data-id="${esc(t.id)}" class="px-2.5 h-7 rounded-md border border-indigo-700 text-indigo-300 hover:bg-indigo-950 transition text-[11px] font-semibold"><i class="fa-solid fa-plus mr-1"></i>${esc(T('env.setSecret', 'Définir'))}</button>`;
    }
    const sh = st.shown[t.id];
    return `<div class="flex items-center gap-1.5">
      <span class="font-mono text-slate-100 ${sh ? 'break-all' : 'tracking-widest text-slate-400'}">${sh ? esc(sh.value) : '••••••••••'}</span>
      <button type="button" data-act="${sh ? 'hide' : 'reveal'}" data-id="${esc(t.id)}" class="${ICON_BTN}" title="${esc(sh ? T('env.hide', 'Masquer') : T('env.reveal', 'Afficher'))}"><i class="fa-regular ${sh ? 'fa-eye-slash' : 'fa-eye'}"></i></button>
      <button type="button" data-act="copy" data-id="${esc(t.id)}" class="${ICON_BTN}" title="${esc(T('env.copy', 'Copier'))}"><i class="fa-regular fa-copy"></i></button>
      <button type="button" data-act="editsecret" data-id="${esc(t.id)}" class="${ICON_BTN}" title="${esc(T('env.editSecret', 'Modifier le secret'))}"><i class="fa-solid fa-pen"></i></button></div>`;
  }

  function renderRows() {
    const rows = visibleTargets();
    if (!rows.length) {
      $('envRows').innerHTML = `<tr><td colspan="8" class="px-4 py-8 text-center text-slate-500 italic">${esc(T('env.none', 'Aucune cible à afficher.'))}</td></tr>`;
      return;
    }
    $('envRows').innerHTML = rows.map((t) => `
      <tr class="hover:bg-slate-800/60 align-middle">
        <td class="px-3 py-2"><span class="text-[10px] font-bold px-2 py-0.5 rounded border ${ENV_BADGE[t.env] || 'border-slate-600 text-slate-300'}">${esc(String(t.env || '').toUpperCase())}</span></td>
        <td class="px-3 py-2 font-semibold text-slate-100">${esc(t.label)}</td>
        <td class="px-3 py-2 font-mono text-slate-300 max-w-[20rem] truncate" title="${esc(t.url)}">${esc(t.url)}</td>
        <td class="px-3 py-2 font-mono text-slate-300">${esc(t.clientId || '—')}</td>
        <td class="px-3 py-2"><span class="font-mono text-[10px] px-1.5 py-0.5 rounded border border-slate-600 text-slate-400">${esc(t.scope || '')}</span></td>
        <td class="px-3 py-2">${secretCell(t)}</td>
        <td class="px-3 py-2 text-[11px] text-slate-400 whitespace-nowrap">${t.updatedAt ? `${esc(fmtDate(t.updatedAt))}<br><span class="text-slate-500">${esc(profileLabel(t.updatedBy))}</span>` : '—'}</td>
        <td class="px-3 py-2 text-right whitespace-nowrap">
          <button type="button" data-act="history" data-id="${esc(t.id)}" class="${ICON_BTN}" title="${esc(T('env.showHistory', 'Voir l\'historique'))}"><i class="fa-solid fa-clock-rotate-left"></i></button>
          ${canStructure(t) ? `<button type="button" data-act="edit" data-id="${esc(t.id)}" class="${ICON_BTN}" title="${esc(T('admin.tEdit', 'Modifier'))}"><i class="fa-solid fa-pen-to-square"></i></button>
          <button type="button" data-act="delete" data-id="${esc(t.id)}" class="${ICON_BTN} hover:!bg-rose-700" title="${esc(T('admin.tDelete', 'Supprimer'))}"><i class="fa-solid fa-trash-can"></i></button>` : ''}
        </td>
      </tr>`).join('');
    const inp = document.querySelector('[data-secret-input]');
    if (inp) inp.focus();
  }

  // ── Historique ────────────────────────────────────────────────────
  const ACTION_LABEL = {
    'target-created': ['env.act.created', 'Cible créée'], 'target-updated': ['env.act.updated', 'Cible modifiée'],
    'target-deleted': ['env.act.deleted', 'Cible supprimée'], 'secret-set': ['env.act.secretSet', 'Secret défini'],
    'secret-changed': ['env.act.secretChanged', 'Secret modifié'], 'secret-removed': ['env.act.secretRemoved', 'Secret supprimé'],
    'secret-revealed': ['env.act.secretRevealed', 'Secret affiché'],
  };
  const ACTION_TONE = { 'target-deleted': 'text-rose-300', 'secret-removed': 'text-rose-300', 'secret-revealed': 'text-slate-400', 'secret-changed': 'text-amber-300', 'secret-set': 'text-emerald-300', 'target-created': 'text-emerald-300', 'target-updated': 'text-indigo-300' };
  const FIELD_LABEL = { label: ['admin.tLabel', 'Libellé'], url: ['admin.tUrl', 'URL'], clientId: ['admin.tClientId', 'Client ID'], scope: ['admin.tScope', 'Scope'], env: ['admin.tEnv', 'Environnement'] };

  function renderHistory() {
    const sel = $('envHistFilter');
    const opts = [`<option value="">${esc(T('env.histAll', 'Toutes les cibles'))}</option>`]
      .concat(allowedTargets().map((t) => `<option value="${esc(t.id)}" ${st.hist === t.id ? 'selected' : ''}>[${esc(String(t.env).toUpperCase())}] ${esc(t.label)}</option>`));
    sel.innerHTML = opts.join('');
    const allowedIds = new Set(allowedTargets().map((t) => t.id));
    // Un profil ne voit l'historique que des environnements qui lui sont autorisés (ou de cibles supprimées).
    const list = H.list(st.hist ? { targetId: st.hist } : null)
      .filter((e) => !e.targetId || allowedIds.has(e.targetId) || e.action === 'target-deleted' && A.isAdmin())
      .slice(0, 300);
    if (!list.length) {
      $('envHistRows').innerHTML = `<tr><td colspan="5" class="px-4 py-6 text-center text-slate-500 italic">${esc(T('env.histNone', 'Aucune modification enregistrée.'))}</td></tr>`;
      return;
    }
    $('envHistRows').innerHTML = list.map((e) => {
      const [k, f] = ACTION_LABEL[e.action] || ['', e.action];
      const details = (e.changes || []).map((c) => {
        const [fk, ff] = FIELD_LABEL[c.field] || ['', c.field];
        return `<div class="font-mono"><span class="text-slate-500">${esc(T(fk, ff))}</span> ${c.from ? `<span class="text-rose-300 line-through">${esc(c.from)}</span> → ` : ''}<span class="text-emerald-300">${esc(c.to)}</span></div>`;
      }).join('') + (e.note ? `<div class="text-slate-500 italic">${esc(e.note)}</div>` : '');
      return `<tr class="align-top">
        <td class="px-3 py-1.5 whitespace-nowrap text-slate-400">${esc(fmtDate(e.ts))}</td>
        <td class="px-3 py-1.5 text-slate-300">${esc(profileLabel(e.profile))}</td>
        <td class="px-3 py-1.5 text-slate-200">${e.env ? `<span class="text-[9px] font-bold px-1.5 py-0.5 rounded border mr-1 ${ENV_BADGE[e.env] || ''}">${esc(String(e.env).toUpperCase())}</span>` : ''}${esc(e.label || '')}</td>
        <td class="px-3 py-1.5 font-semibold ${ACTION_TONE[e.action] || 'text-slate-300'}">${esc(k ? T(k, f) : f)}</td>
        <td class="px-3 py-1.5">${details || '<span class="text-slate-600">—</span>'}</td></tr>`;
    }).join('');
  }

  function renderAll() {
    renderBanner(); renderFilters(); renderRows(); renderHistory();
  }

  async function refresh() { await refreshPresence(); renderAll(); }

  // ── Déverrouillage ────────────────────────────────────────────────
  async function askUnlock() {
    const ok = await UI.askPassword({
      title: T('env.unlockTitle', 'Déverrouiller les secrets'),
      message: esc(T('env.unlockMsg', 'Saisissez le mot de passe de votre profil. L\'accès aux secrets reste ouvert 8 heures.')),
      goLabel: T('env.unlock', 'Déverrouiller'), skipLabel: T('common.cancel', 'Annuler'),
      verify: async (pw) => {
        const r = await A.unlockSecrets(pw);
        if (!r.ok) throw new Error(r.reason === 'wait' ? 'WAIT' : 'BAD_PASSWORD');
        return true;
      },
    });
    if (ok) { toast(T('env.unlockedToast', 'Secrets déverrouillés.')); renderAll(); }
  }

  function lockNow() {
    A.lockSecrets();
    Object.values(st.shown).forEach((s) => clearTimeout(s.timer));
    st.shown = {}; st.editing = null;
    renderAll();
  }

  // ── Secrets : afficher / copier / modifier ────────────────────────
  function logReveal(t) {
    const now = Date.now();
    if (now - (st.lastReveal[t.id] || 0) < REVEAL_LOG_GAP_MS) return;
    st.lastReveal[t.id] = now;
    H.add({ action: 'secret-revealed', targetId: t.id, label: t.label, env: t.env });
  }

  async function reveal(t, copy) {
    if (!unlocked()) { askUnlock(); return; }
    const value = await S.get(keyOf(t));
    if (value === null || value === undefined) { toast(T('env.unreadable', 'Secret illisible sur ce poste (enregistré par un autre compte ?).'), true); return; }
    logReveal(t); renderHistory();
    if (copy) {
      try { await navigator.clipboard.writeText(value); toast(T('env.copied', 'Secret copié.')); } catch { toast(T('env.copyFail', 'Copie impossible.'), true); }
      return;
    }
    if (st.shown[t.id]) clearTimeout(st.shown[t.id].timer);
    st.shown[t.id] = { value, timer: setTimeout(() => { delete st.shown[t.id]; renderRows(); }, REVEAL_MS) };
    renderRows();
  }

  function hide(id) {
    if (st.shown[id]) { clearTimeout(st.shown[id].timer); delete st.shown[id]; }
    renderRows();
  }

  async function saveSecret(t) {
    const input = document.querySelector(`[data-secret-input="${CSS.escape(t.id)}"]`);
    const value = input ? input.value : '';
    if (!value) { toast(T('env.emptySecret', 'Saisissez un secret (ou utilisez la corbeille pour le supprimer).'), true); return; }
    if (!unlocked()) { askUnlock(); return; }
    const ok = await S.set(keyOf(t), value);
    if (!ok) { toast(T('env.saveFail', "Échec de l'enregistrement du secret."), true); return; }
    st.editing = null; delete st.shown[t.id];
    await refresh();
    toast(T('env.secretSaved', 'Secret enregistré.'));
  }

  async function deleteSecret(t) {
    if (!(await confirmBox(T('env.delSecretConfirm', 'Supprimer le secret de « {label} » ?', { label: t.label })))) return;
    await S.remove(keyOf(t));
    st.editing = null; delete st.shown[t.id];
    await refresh();
  }

  // ── Ajout / modification / suppression d'une cible ────────────────
  function targetForm(t) {
    const editing = !!t;
    const v = t || { label: '', url: '', clientId: '', scope: 'b2c', env: 'dev' };
    const opt = (val, cur, label) => `<option value="${val}" ${val === cur ? 'selected' : ''}>${esc(label)}</option>`;
    const secretBlock = unlocked()
      ? `<div><label class="block text-slate-400 mb-1">${esc(T('env.secretOpt', 'Client Secret (laisser vide pour ne pas le modifier)'))}</label>
           <input data-f="secret" type="password" autocomplete="new-password" class="${INPUT}"></div>`
      : `<p class="text-[11px] text-slate-500">${esc(T('env.secretLockedNote', 'Déverrouillez les secrets pour définir le Client Secret dans ce formulaire.'))}</p>`;
    const m = UI.modal({
      title: editing ? T('env.editTitle', 'Modifier la cible') : T('env.addTitle', 'Ajouter une cible'), icon: 'fa-solid fa-server',
      body: `<div class="grid grid-cols-2 gap-3">
        <div class="col-span-2"><label class="block text-slate-400 mb-1">${esc(T('admin.tLabel', 'Libellé'))}</label><input data-f="label" class="${INPUT}" value="${esc(v.label)}"></div>
        <div class="col-span-2"><label class="block text-slate-400 mb-1">${esc(T('admin.tUrl', 'URL'))}</label><input data-f="url" class="${INPUT}" placeholder="https://…" value="${esc(v.url)}"></div>
        <div class="col-span-2"><label class="block text-slate-400 mb-1">${esc(T('admin.tClientId', 'Client ID'))}</label><input data-f="clientId" class="${INPUT}" value="${esc(v.clientId || '')}"></div>
        <div><label class="block text-slate-400 mb-1">${esc(T('admin.tScope', 'Scope'))}</label>
          <select data-f="scope" class="${INPUT}">${opt('b2c', v.scope, 'b2c')}${opt('b2b', v.scope, 'b2b')}</select></div>
        <div><label class="block text-slate-400 mb-1">${esc(T('admin.tEnv', 'Environnement'))}</label>
          <select data-f="env" class="${INPUT}">${opt('dev', v.env, envLabel('dev'))}${opt('preprod', v.env, envLabel('preprod'))}${opt('prod', v.env, envLabel('prod'))}</select></div>
        <div class="col-span-2">${secretBlock}</div></div>`,
      buttons: [
        { label: T('common.cancel', 'Annuler'), onClick: (api) => api.close() },
        { label: T('env.save', 'Enregistrer'), primary: true, onClick: async (api) => submitTarget(api, t) },
      ],
    });
    return m;
  }

  async function submitTarget(api, before) {
    const val = (f) => { const el = api.q(`[data-f="${f}"]`); return el ? el.value.trim() : ''; };
    const data = { label: val('label'), url: val('url'), clientId: val('clientId'), scope: val('scope'), env: val('env') };
    const secret = api.q('[data-f="secret"]') ? api.q('[data-f="secret"]').value : '';
    try { const u = new URL(data.url); if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(); }
    catch { api.error(T('env.errUrl', "L'URL doit commencer par http:// ou https://.")); return; }
    if (!data.label) data.label = data.url;
    if ((data.env === 'prod' || (before && before.env === 'prod')) && !A.isSuperadmin()) {
      api.error(T('admin.tProdDenied', 'Seul un super admin peut ajouter une cible de production.')); return;
    }
    const dup = A.getTargets().find((x) => (!before || x.id !== before.id) && S.normUrl(x.url) === S.normUrl(data.url) && (x.clientId || '') === data.clientId);
    if (dup) { api.error(T('env.errDup', 'Une cible avec cette URL et ce Client ID existe déjà (« {label} »).', { label: dup.label })); return; }

    if (!before) {
      A.addTarget(data);
      const created = A.getTargets().find((x) => S.normUrl(x.url) === S.normUrl(data.url) && (x.clientId || '') === data.clientId);
      H.add({ action: 'target-created', targetId: created.id, label: data.label, env: data.env, changes: H.diff({}, data) });
      if (secret) await S.set(keyOf(created), secret);
    } else {
      const oldKey = keyOf(before);
      const changes = H.diff(before, data);
      const keyChanges = S.targetKey(data.url, data.clientId) !== oldKey;
      let moved = false;
      if (keyChanges) moved = await S.move(oldKey, S.targetKey(data.url, data.clientId));   // le secret suit la cible
      A.updateTarget(before.id, data);
      if (changes.length) H.add({ action: 'target-updated', targetId: before.id, label: data.label, env: data.env, changes, note: moved ? T('env.noteMoved', 'Le secret enregistré a été conservé.') : '' });
      if (secret) await S.set(S.targetKey(data.url, data.clientId), secret);
    }
    api.close();
    await refresh();
  }

  async function deleteTarget(t) {
    if (!(await confirmBox(T('env.delConfirm', 'Supprimer la cible « {label} » et son secret enregistré ?', { label: t.label })))) return;
    await S.remove(keyOf(t));   // journalisé et date mise à jour par SecretStore
    A.removeTarget(t.id);
    H.add({ action: 'target-deleted', targetId: t.id, label: t.label, env: t.env, changes: FIELDS_SNAPSHOT(t) });
    await refresh();
  }
  const FIELDS_SNAPSHOT = (t) => H.FIELDS.map((f) => ({ field: f, from: t[f] || '', to: '' })).filter((c) => c.from);

  // ── Événements ────────────────────────────────────────────────────
  function onClick(e) {
    const envBtn = e.target.closest('[data-env]');
    if (envBtn) { st.env = envBtn.dataset.env; renderFilters(); renderRows(); return; }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const t = b.dataset.id ? A.getTarget(b.dataset.id) : null;
    switch (b.dataset.act) {
      case 'unlock': askUnlock(); break;
      case 'lock': lockNow(); break;
      case 'reveal': if (t) reveal(t, false); break;
      case 'hide': hide(b.dataset.id); break;
      case 'copy': if (t) reveal(t, true); break;
      case 'editsecret': if (!unlocked()) { askUnlock(); break; } st.editing = b.dataset.id; renderRows(); break;
      case 'cancelsecret': st.editing = null; renderRows(); break;
      case 'savesecret': if (t) saveSecret(t); break;
      case 'delsecret': if (t) deleteSecret(t); break;
      case 'toggleinput': {
        const input = document.querySelector(`[data-secret-input="${CSS.escape(b.dataset.id)}"]`);
        if (input) { input.type = input.type === 'password' ? 'text' : 'password'; b.querySelector('i').className = input.type === 'password' ? 'fa-regular fa-eye' : 'fa-regular fa-eye-slash'; }
        break;
      }
      case 'history': st.hist = b.dataset.id; renderHistory(); $('envHistFilter').scrollIntoView({ behavior: 'smooth', block: 'center' }); break;
      case 'edit': if (t && canStructure(t)) targetForm(t); break;
      case 'delete': if (t && canStructure(t)) deleteTarget(t); break;
      default: break;
    }
  }

  function init() {
    document.addEventListener('click', onClick);
    $('envAddBtn').addEventListener('click', () => targetForm(null));
    $('envSearch').addEventListener('input', (e) => { st.q = e.target.value; renderRows(); });
    $('envHistFilter').addEventListener('change', (e) => { st.hist = e.target.value; renderHistory(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-secret-input]')) {
        const t = A.getTarget(e.target.dataset.secretInput); if (t) saveSecret(t);
      }
    });
    // Le bandeau (temps restant) et l'expiration du déverrouillage se mettent à jour tout seuls.
    let wasUnlocked = unlocked();
    setInterval(() => {
      const now = unlocked();
      if (now !== wasUnlocked) { wasUnlocked = now; if (!now) { st.shown = {}; st.editing = null; } renderAll(); } else renderBanner();
    }, 15000);
    if (window.Login) window.Login.onChange(() => { lockNow(); refresh(); });
    document.addEventListener('i18n:ready', renderAll);
    document.addEventListener('i18n:changed', renderAll);
    refresh();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
