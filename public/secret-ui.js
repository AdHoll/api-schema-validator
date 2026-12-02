/* ════════════════════════════════════════════════════════════════════
 * Interfaces liées aux secrets :
 *  - options de la sauvegarde (inclure les secrets, chiffrés par un mot de passe) ;
 *  - restauration des secrets d'une sauvegarde protégée ;
 *  - partage d'une cible (URL, Client ID, scope, environnement, Client Secret) sous forme de bloc
 *    chiffré par un mot de passe de partage, à transmettre par un AUTRE canal que le bloc ;
 *  - import d'une cible reçue.
 *
 * Le partage n'a pas de serveur : l'expiration est contrôlée par l'application du destinataire et
 * ne remplace pas une révocation. Voir SecretStore pour le chiffrement.
 * ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const T = (k, f, v) => (typeof tr === 'function' ? tr(k, f, v) : f);
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const MIN_PWD = 10;

  const INPUT = 'w-full bg-slate-800 border border-slate-700 rounded-md px-2.5 py-1.5 text-xs font-mono text-slate-100 placeholder-slate-600 focus:outline-none focus:border-indigo-500';
  const BTN_PRIMARY = 'px-4 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white border border-indigo-500 transition disabled:opacity-40';
  const BTN_SECOND = 'px-4 py-1.5 text-xs font-semibold rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-200 border border-slate-600 transition';

  // ── Fenêtre modale minimale ───────────────────────────────────────
  // buttons : [{ label, primary?, id?, onClick(api) }]. onClick peut appeler api.close().
  function modal({ title, icon, body, buttons }) {
    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 z-[95] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4';
    overlay.innerHTML = `<div class="bg-slate-900 border border-slate-700 rounded-xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
      <div class="px-5 py-3 border-b border-slate-700 flex items-center gap-2 text-sm font-semibold text-slate-100">
        <i class="${esc(icon || 'fa-solid fa-shield-halved')} text-indigo-400"></i><span>${esc(title)}</span></div>
      <div class="p-5 space-y-3 text-xs text-slate-300 overflow-y-auto" data-body>${body}</div>
      <div data-err class="hidden px-5 pb-2 text-xs text-rose-400"></div>
      <div class="px-5 py-3 border-t border-slate-700 bg-slate-800/50 flex justify-end gap-2" data-foot></div></div>`;
    document.body.appendChild(overlay);
    const api = {
      root: overlay,
      q: (sel) => overlay.querySelector(sel),
      close: () => { overlay.remove(); document.removeEventListener('keydown', onKey); },
      error: (msg) => { const e = overlay.querySelector('[data-err]'); e.textContent = msg || ''; e.classList.toggle('hidden', !msg); },
    };
    const onKey = (e) => { if (e.key === 'Escape') api.close(); };
    document.addEventListener('keydown', onKey);
    const foot = overlay.querySelector('[data-foot]');
    (buttons || []).forEach((b) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = b.primary ? BTN_PRIMARY : BTN_SECOND;
      el.textContent = b.label;
      if (b.id) el.id = b.id;
      el.addEventListener('click', () => b.onClick && b.onClick(api, el));
      foot.appendChild(el);
    });
    return api;
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
    return Promise.resolve(false);
  }

  function downloadText(text, filename) {
    const blob = new Blob([text], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ── Sauvegarde : inclure ou non les secrets ───────────────────────
  // Résout null (annulé) ou { password } ('' = sans secrets).
  function backupOptions(nSecrets) {
    return new Promise((resolve) => {
      const body = nSecrets === 0
        ? `<p>${esc(T('sec.bkNone', 'Aucun secret mémorisé : la sauvegarde ne contient que des données non secrètes.'))}</p>`
        : `<label class="flex items-start gap-2 cursor-pointer">
             <input type="checkbox" data-incl class="mt-0.5 accent-indigo-500" checked>
             <span>${esc(T('sec.bkIncl', 'Inclure les {n} secret(s) mémorisé(s), chiffrés par un mot de passe de sauvegarde', { n: nSecrets }))}</span></label>
           <div data-pwd class="space-y-2">
             <input type="password" data-p1 class="${INPUT}" autocomplete="new-password" placeholder="${esc(T('sec.bkPwd', 'Mot de passe de sauvegarde'))}">
             <input type="password" data-p2 class="${INPUT}" autocomplete="new-password" placeholder="${esc(T('sec.bkPwd2', 'Confirmer le mot de passe'))}">
             <p class="text-[11px] text-slate-500">${esc(T('sec.bkHint', 'Sans ce mot de passe, les secrets du fichier sont illisibles. Il n\'est pas récupérable.'))}</p>
           </div>`;
      let done = false;
      const finish = (v, api) => { if (done) return; done = true; api.close(); resolve(v); };
      const m = modal({
        title: T('sec.bkTitle', 'Sauvegarder mes données'), icon: 'fa-solid fa-box-archive', body,
        buttons: [
          { label: T('common.cancel', 'Annuler'), onClick: (api) => finish(null, api) },
          {
            label: T('sec.bkGo', 'Sauvegarder'), primary: true, onClick: (api) => {
              const incl = api.q('[data-incl]');
              if (!incl || !incl.checked) { finish({ password: '' }, api); return; }
              const p1 = api.q('[data-p1]').value; const p2 = api.q('[data-p2]').value;
              if (p1.length < MIN_PWD) { api.error(T('sec.pwdShort', 'Mot de passe trop court ({n} caractères minimum).', { n: MIN_PWD })); return; }
              if (p1 !== p2) { api.error(T('sec.pwdMismatch', 'Les mots de passe ne correspondent pas.')); return; }
              finish({ password: p1 }, api);
            },
          },
        ],
      });
      const incl = m.q('[data-incl]');
      if (incl) incl.addEventListener('change', () => m.q('[data-pwd]').classList.toggle('hidden', !incl.checked));
      m.root.addEventListener('click', (e) => { if (e.target === m.root) finish(null, m); });
    });
  }

  // ── Demande d'un mot de passe avec vérification (réessai tant que faux) ──
  // verify(password) : async, doit lever BAD_PASSWORD si faux. Résout son résultat, ou null si passé.
  function askPassword({ title, message, goLabel, skipLabel, verify }) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v, api) => { if (done) return; done = true; api.close(); resolve(v); };
      const m = modal({
        title, icon: 'fa-solid fa-key',
        body: `<p>${message}</p><input type="password" data-pw class="${INPUT}" autocomplete="off" placeholder="${esc(T('sec.pwd', 'Mot de passe'))}">`,
        buttons: [
          { label: skipLabel, onClick: (api) => finish(null, api) },
          {
            label: goLabel, primary: true, onClick: async (api, btn) => {
              const pw = api.q('[data-pw]').value;
              if (!pw) return;
              btn.disabled = true; api.error('');
              try { finish(await verify(pw), api); }
              catch (e) {
                btn.disabled = false;
                const msg = e && e.message;
                api.error(msg === 'BAD_PASSWORD' ? T('sec.badPwd', 'Mot de passe incorrect.')
                  : msg === 'WAIT' ? T('sec.wait', 'Trop d\'essais : patientez 30 secondes.')
                    : T('sec.badFile', 'Contenu invalide ou altéré.'));
              }
            },
          },
        ],
      });
      m.q('[data-pw]').focus();
      m.q('[data-pw]').addEventListener('keydown', (e) => { if (e.key === 'Enter') m.root.querySelector('[data-foot] button:last-child').click(); });
    });
  }

  // Restaure les secrets d'une sauvegarde protégée. Renvoie le nombre de secrets restaurés (0 si passé).
  async function restoreBackupSecrets(payload) {
    if (!payload || !payload.secrets) return 0;
    const result = await askPassword({
      title: T('sec.rsTitle', 'Secrets de la sauvegarde'),
      message: esc(T('sec.rsMsg', 'Cette sauvegarde contient des secrets chiffrés. Saisissez le mot de passe de sauvegarde.')),
      goLabel: T('sec.rsGo', 'Déchiffrer'), skipLabel: T('sec.rsSkip', 'Ne pas restaurer les secrets'),
      verify: (pw) => window.SecretStore.open(payload.secrets, pw),
    });
    if (!result) return 0;
    let n = 0;
    for (const [k, v] of Object.entries(result)) {
      if (typeof k === 'string' && (k.startsWith('target:') || k.startsWith('scn:')) && typeof v === 'string') {
        if (await window.SecretStore.set(k, v)) n++;
      }
    }
    return n;
  }

  // ── Partage d'une cible ───────────────────────────────────────────
  async function shareTarget() {
    const tgt = window.Auth && targetSelect.value ? window.Auth.getTarget(targetSelect.value) : null;
    if (!tgt) { alert(T('sec.shNeedTarget', "Choisissez d'abord une cible.")); return; }
    const secret = clientSecretInput.value;
    if (!secret) { alert(T('sec.shNeedSecret', 'Saisissez le Client Secret de cette cible avant de la partager.')); return; }

    let pass = window.SecretStore.makePassphrase();
    let blockText = '';
    const EXPIRY = { '1h': 3600e3, '24h': 86400e3, '7d': 7 * 86400e3, none: 0 };

    const m = modal({
      title: T('sec.shTitle', 'Partager cette cible'), icon: 'fa-solid fa-share-nodes',
      body: `<p>${esc(T('sec.shContent', 'Contenu partagé : URL, Client ID, scope, environnement et Client Secret de « {label} ».', { label: tgt.label }))}</p>
        <div><label class="block text-slate-400 mb-1">${esc(T('sec.shPwd', 'Mot de passe de partage (à transmettre par un AUTRE canal que le bloc)'))}</label>
          <div class="flex gap-2"><input data-pass readonly class="${INPUT}">
            <button type="button" data-regen class="${BTN_SECOND}" title="${esc(T('sec.shRegen', 'Régénérer'))}"><i class="fa-solid fa-rotate"></i></button>
            <button type="button" data-copypass class="${BTN_SECOND}" title="${esc(T('sec.shCopyPwd', 'Copier le mot de passe'))}"><i class="fa-regular fa-copy"></i></button></div></div>
        <div><label class="block text-slate-400 mb-1">${esc(T('sec.shExpiry', 'Validité'))}</label>
          <select data-exp class="${INPUT}">
            <option value="1h">${esc(T('sec.shExp1h', '1 heure'))}</option>
            <option value="24h" selected>${esc(T('sec.shExp24', '24 heures'))}</option>
            <option value="7d">${esc(T('sec.shExp7d', '7 jours'))}</option>
            <option value="none">${esc(T('sec.shExpNone', 'Sans limite'))}</option></select></div>
        <div data-out class="hidden space-y-2">
          <label class="block text-slate-400">${esc(T('sec.shBlock', 'Bloc à transmettre (Teams, mail…)'))}</label>
          <textarea data-block readonly rows="5" class="${INPUT} break-all"></textarea>
          <div class="flex gap-2"><button type="button" data-copyblock class="${BTN_SECOND}"><i class="fa-regular fa-copy mr-1"></i>${esc(T('sec.shCopyBlock', 'Copier le bloc'))}</button>
            <button type="button" data-saveblock class="${BTN_SECOND}"><i class="fa-solid fa-file-arrow-down mr-1"></i>${esc(T('sec.shSaveFile', 'Enregistrer en fichier'))}</button></div></div>
        <p class="text-[11px] text-amber-300/90"><i class="fa-solid fa-triangle-exclamation mr-1"></i>${esc(T('sec.shWarn', "L'expiration est contrôlée par l'application du destinataire : elle ne remplace pas une révocation. Envoyez le bloc et le mot de passe par deux canaux différents."))}</p>`,
      buttons: [
        { label: T('sec.close', 'Fermer'), onClick: (api) => api.close() },
        {
          label: T('sec.shGen', 'Générer le bloc'), primary: true, onClick: async (api, btn) => {
            btn.disabled = true; api.error('');
            try {
              const ms = EXPIRY[api.q('[data-exp]').value];
              const now = Date.now();
              const payload = {
                kind: 'target', label: tgt.label, url: tgt.url, clientId: tgt.clientId || '', scope: tgt.scope || 'b2c',
                env: tgt.env || 'dev', secret, createdAt: new Date(now).toISOString(), expiresAt: ms ? new Date(now + ms).toISOString() : null,
              };
              blockText = window.SecretStore.packBlock(await window.SecretStore.seal(payload, pass));
              api.q('[data-block]').value = blockText;
              api.q('[data-out]').classList.remove('hidden');
            } catch { api.error(T('sec.badFile', 'Contenu invalide ou altéré.')); }
            btn.disabled = false;
          },
        },
      ],
    });
    const passEl = m.q('[data-pass]');
    passEl.value = pass;
    m.q('[data-regen]').addEventListener('click', () => {
      pass = window.SecretStore.makePassphrase(); passEl.value = pass;
      blockText = ''; m.q('[data-out]').classList.add('hidden');   // l'ancien bloc ne correspond plus à ce mot de passe
    });
    m.q('[data-copypass]').addEventListener('click', () => copyText(pass));
    m.q('[data-copyblock]').addEventListener('click', () => copyText(blockText));
    m.q('[data-saveblock]').addEventListener('click', () => {
      if (blockText) downloadText(blockText, `vivapi-partage-${tgt.label.replace(/[^\w.-]+/g, '_')}-${new Date().toISOString().slice(0, 10)}.txt`);
    });
  }

  // ── Import d'une cible reçue ──────────────────────────────────────
  const validUrl = (u) => { try { const x = new URL(u); return x.protocol === 'http:' || x.protocol === 'https:'; } catch { return false; } };
  const norm = (u) => String(u || '').trim().replace(/\/+$/, '').toLowerCase();

  async function applySharedTarget(p) {
    const A = window.Auth;
    const fields = { label: String(p.label || p.url).slice(0, 120), url: String(p.url).trim(), clientId: String(p.clientId || '').slice(0, 200), scope: p.scope, env: p.env };
    const existing = A.getTargets().find((t) => norm(t.url) === norm(fields.url) && (t.clientId || '') === fields.clientId);
    if (existing) {
      const ok = typeof showConfirmModal === 'function' ? await showConfirmModal({
        title: T('sec.imTitle', 'Importer une cible reçue'),
        message: esc(T('sec.imUpdate', 'Cette cible existe déjà (« {label} »). La mettre à jour avec ces valeurs ?', { label: existing.label })),
        icon: 'fa-solid fa-circle-question', iconClass: 'text-indigo-400',
        okLabel: T('common.yes', 'Oui'), cancelLabel: T('common.no', 'Non'),
        okStyle: 'bg-indigo-600 hover:bg-indigo-500 text-white border border-indigo-500',
        cancelStyle: 'bg-slate-700 hover:bg-slate-600 text-slate-200 border border-slate-600',
      }) : true;
      if (!ok) return { cancelled: true };
      A.updateTarget(existing.id, fields);
    } else {
      A.addTarget(fields);
    }
    const saved = A.getTargets().find((t) => norm(t.url) === norm(fields.url) && (t.clientId || '') === fields.clientId);

    // Le secret est mémorisé dans le stockage sécurisé (production comprise), clé = URL + Client ID.
    const stored = await window.SecretStore.set(window.SecretStore.targetKey(fields.url, fields.clientId), p.secret);
    if (typeof renderTargetSelect === 'function') renderTargetSelect();
    let visible = false;
    if (saved && Array.from(targetSelect.options).some((o) => o.value === saved.id)) {
      targetSelect.value = saved.id;
      if (typeof applySelectedTarget === 'function') applySelectedTarget();
      visible = true;
    }
    return { label: fields.label, env: fields.env, stored, visible };
  }

  function importShared() {
    const m = modal({
      title: T('sec.imTitle', 'Importer une cible reçue'), icon: 'fa-solid fa-file-import',
      body: `<div><label class="block text-slate-400 mb-1">${esc(T('sec.imBlock', 'Bloc reçu (collez-le ou choisissez le fichier)'))}</label>
          <textarea data-block rows="5" class="${INPUT} break-all" placeholder="VIVAPI-SHARE:1:…"></textarea>
          <button type="button" data-file class="${BTN_SECOND} mt-2"><i class="fa-solid fa-folder-open mr-1"></i>${esc(T('sec.imFile', 'Choisir un fichier…'))}</button>
          <input type="file" data-fileinput accept=".txt,text/plain" class="hidden"></div>
        <div><label class="block text-slate-400 mb-1">${esc(T('sec.imPwd', 'Mot de passe de partage'))}</label>
          <input type="password" data-pw class="${INPUT}" autocomplete="off"></div>`,
      buttons: [
        { label: T('common.cancel', 'Annuler'), onClick: (api) => api.close() },
        {
          label: T('sec.imGo', 'Importer'), primary: true, onClick: async (api, btn) => {
            api.error('');
            const text = api.q('[data-block]').value; const pw = api.q('[data-pw]').value;
            if (!text.trim() || !pw) return;
            btn.disabled = true;
            try {
              let env;
              try { env = window.SecretStore.unpackBlock(text); } catch { api.error(T('sec.imBad', 'Bloc invalide.')); return; }
              let p;
              try { p = await window.SecretStore.open(env, pw); }
              catch (e) { api.error(e.message === 'BAD_PASSWORD' ? T('sec.badPwd', 'Mot de passe incorrect.') : T('sec.imBad', 'Bloc invalide.')); return; }
              if (!p || p.kind !== 'target' || !validUrl(p.url) || !['b2b', 'b2c'].includes(p.scope) || !['dev', 'preprod', 'prod'].includes(p.env) || typeof p.secret !== 'string') {
                api.error(T('sec.imKind', 'Ce bloc ne contient pas de cible valide.')); return;
              }
              if (p.expiresAt && Date.now() > Date.parse(p.expiresAt)) {
                api.error(T('sec.imExpired', 'Ce partage a expiré le {date}.', { date: new Date(p.expiresAt).toLocaleString() })); return;
              }
              const r = await applySharedTarget(p);
              if (r.cancelled) return;
              api.close();
              const extra = r.stored ? T('sec.imStored', 'Secret mémorisé sur ce poste.') : '';
              const vis = r.visible ? '' : ' ' + T('sec.imHidden', "La cible n'est pas visible avec votre profil (environnement non autorisé).");
              alert(T('sec.imDone', 'Cible « {label} » importée.', { label: r.label }) + ' ' + extra + vis);
            } finally { btn.disabled = false; }
          },
        },
      ],
    });
    const fi = m.q('[data-fileinput]');
    m.q('[data-file]').addEventListener('click', () => fi.click());
    fi.addEventListener('change', async () => { const f = fi.files && fi.files[0]; if (f) m.q('[data-block]').value = (await f.text()).trim(); fi.value = ''; });
  }

  function init() {
    const sh = document.getElementById('shareTargetBtn');
    const im = document.getElementById('importTargetBtn');
    if (sh) sh.addEventListener('click', () => shareTarget());
    if (im) im.addEventListener('click', () => importShared());
  }

  window.SecretUI = { modal, backupOptions, askPassword, restoreBackupSecrets, shareTarget, importShared };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
