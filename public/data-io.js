/* ════════════════════════════════════════════════════════════════════
 * Sauvegarde / restauration des données locales (localStorage) dans un fichier JSON.
 *
 * Sert surtout à changer de poste ou à passer du navigateur à l'application de bureau : le
 * localStorage est propre à chaque « origine » (navigateur + adresse + port), donc il ne suit pas.
 *
 *  Inclus   : toutes les clés « validator_* » (paramètres, corps, cartes, valeurs initiales,
 *             historique des cibles avec secrets chiffrés, favoris…) et la langue.
 *  Admin    : la configuration (profils, droits, cibles : clé vivapi_config_v1) n'est exportée et
 *             restaurée que par un super admin / sous admin.
 *  Exclu    : la session (profil connecté) et l'historique des YAML (IndexedDB).
 *
 * Le fichier contient des données sensibles (secrets mémorisés chiffrés par obfuscation locale,
 * mots de passe hachés) : à ranger comme un secret.
 * ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const FORMAT = 'vivapi-local-data';
  const DATA_PREFIX = 'validator_';
  const SHARED_KEYS = ['app_lang'];
  const CONFIG_KEY = 'vivapi_config_v1';

  const T = (k, f, v) => (typeof tr === 'function' ? tr(k, f, v) : f);
  const isAdmin = () => !!(window.Auth && window.Auth.isAdmin && window.Auth.isAdmin(window.Auth.getCurrentProfile()));

  const keyAllowed = (k, includeConfig) =>
    k.startsWith(DATA_PREFIX) || SHARED_KEYS.includes(k) || (includeConfig && k === CONFIG_KEY);

  function exportAll() {
    const includeConfig = isAdmin();
    const data = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (keyAllowed(k, includeConfig)) data[k] = localStorage.getItem(k);
    }
    const payload = {
      format: FORMAT, version: 1, exportedAt: new Date().toISOString(),
      app: (document.getElementById('appVersion') || {}).textContent || '',
      includesConfig: includeConfig && CONFIG_KEY in data,
      data,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `vivapi-donnees-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Écrit les clés autorisées du fichier dans le localStorage. Renvoie le nombre de clés restaurées.
  function restore(payload, opts) {
    const includeConfig = !!(opts && opts.includeConfig);
    let n = 0;
    for (const [k, v] of Object.entries((payload && payload.data) || {})) {
      if (typeof v !== 'string' || !keyAllowed(k, includeConfig)) continue;
      try { localStorage.setItem(k, v); n++; } catch { /* quota : on ignore la clé */ }
    }
    return n;
  }

  const valid = (p) => !!(p && p.format === FORMAT && p.data && typeof p.data === 'object');

  async function onImportFile(e) {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    let payload;
    try { payload = JSON.parse(await f.text()); } catch { payload = null; }
    if (!valid(payload)) { alert(T('data.bad', 'Fichier de données invalide.')); return; }

    const admin = isAdmin();
    const total = Object.keys(payload.data).filter((k) => keyAllowed(k, admin)).length;
    const skipped = payload.includesConfig && !admin;
    const ok = typeof showConfirmModal === 'function' ? await showConfirmModal({
      title: T('data.confirmTitle', 'Restaurer les données'),
      message: T('data.confirmMsg', 'Restaurer {n} entrée(s) depuis ce fichier ? Les valeurs actuelles portant la même clé seront remplacées.', { n: total })
        + (skipped ? '<br><br>' + T('data.skipConfig', 'La configuration (profils, droits, cibles) ne sera pas restaurée : réservé aux administrateurs.') : ''),
      icon: 'fa-solid fa-box-open', iconClass: 'text-indigo-400',
      okLabel: T('data.restore', 'Restaurer'), cancelLabel: T('common.cancel', 'Annuler'),
      okStyle: 'bg-indigo-600 hover:bg-indigo-500 text-white border border-indigo-500',
      cancelStyle: 'bg-slate-700 hover:bg-slate-600 text-slate-200 border border-slate-600',
    }) : confirm(T('data.confirmMsg', 'Restaurer {n} entrée(s) ?', { n: total }));
    if (!ok) return;
    restore(payload, { includeConfig: admin });
    location.reload();   // l'interface relit tout le localStorage au chargement
  }

  function init() {
    const exp = document.getElementById('dataExportBtn');
    const imp = document.getElementById('dataImportBtn');
    const input = document.getElementById('dataImportInput');
    if (!exp || !imp || !input) return;
    exp.addEventListener('click', exportAll);
    imp.addEventListener('click', () => input.click());
    input.addEventListener('change', onImportFile);
  }

  // API utilisée aussi par l'écran de première configuration (login.js).
  window.LocalData = { FORMAT, isValid: valid, restore, exportAll };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
