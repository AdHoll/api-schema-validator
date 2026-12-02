/* ════════════════════════════════════════════════════════════════════
 * Historique des modifications des environnements (cibles) : qui, quand, quoi.
 *
 *  - Champs (libellé, URL, Client ID, scope, environnement) : ancienne et nouvelle valeur.
 *  - Secrets : seulement « défini », « modifié », « supprimé », « affiché » ; JAMAIS la valeur, ni
 *    l'ancienne ni la nouvelle.
 *  - Local à ce poste (localStorage « validator_env_history »), donc inclus dans « Sauvegarder mes données ».
 *    Limité aux 1000 dernières entrées.
 *
 * Alimenté par la page Environnements (champs) et par SecretStore (toute modification de secret,
 * d'où qu'elle vienne : page Environnements, en-tête, import d'une cible partagée).
 * ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const KEY = 'validator_env_history';
  const MAX = 1000;
  const FIELDS = ['label', 'url', 'clientId', 'scope', 'env'];
  const normUrl = (u) => String(u || '').trim().replace(/\/+$/, '').toLowerCase();

  function read() { try { const a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } }
  function write(arr) { try { localStorage.setItem(KEY, JSON.stringify(arr.slice(0, MAX))); } catch { /* ignore */ } }

  // Ajoute une entrée (la plus récente en tête). entry = { action, targetId?, label?, env?, changes?, note? }
  function add(entry) {
    const profile = (window.Auth && window.Auth.getCurrentProfile && window.Auth.getCurrentProfile()) || '';
    const arr = read();
    arr.unshift(Object.assign({ ts: new Date().toISOString(), profile }, entry));
    write(arr);
  }

  function list(filter) {
    const all = read();
    return filter && filter.targetId ? all.filter((e) => e.targetId === filter.targetId) : all;
  }

  // Différences champ par champ entre deux états d'une cible (secrets exclus par construction).
  function diff(before, after) {
    return FIELDS.filter((f) => (before[f] || '') !== (after[f] || '')).map((f) => ({ field: f, from: before[f] || '', to: after[f] || '' }));
  }

  // Retrouve la cible de la configuration correspondant à une clé de secret "target:<url>|<clientId>".
  function targetOfKey(key) {
    if (!window.Auth) return null;
    const body = String(key).slice('target:'.length);
    const i = body.lastIndexOf('|');
    const url = body.slice(0, i); const cid = body.slice(i + 1);
    return window.Auth.getTargets().find((t) => normUrl(t.url) === url && (t.clientId || '') === cid) || null;
  }

  // Appelé par SecretStore à chaque vraie modification d'un secret de cible.
  function onSecret(key, action) {
    const t = targetOfKey(key);
    add({
      action: 'secret-' + action,
      targetId: t ? t.id : '',
      label: t ? t.label : key.slice('target:'.length).split('|')[0],
      env: t ? t.env : '',
    });
    if (t && window.Auth.touchTarget) window.Auth.touchTarget(t.id);   // date de modification de l'entrée
  }

  window.EnvAudit = { add, list, diff, onSecret, FIELDS, KEY };
})();
