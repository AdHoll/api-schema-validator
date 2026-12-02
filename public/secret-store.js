/* ════════════════════════════════════════════════════════════════════
 * Stockage des secrets (Client Secret des cibles, mots de passe de compte des scénarios).
 *
 *  - Application de bureau : Electron safeStorage (chiffrement Windows DPAPI, clé liée au compte
 *    utilisateur) via le pont window.vivapiSecrets. Rien n'est dans le localStorage.
 *  - Navigateur (ou safeStorage indisponible) : repli local obfusqué (clé fixe dans le code),
 *    rangé hors du préfixe « validator_ » donc jamais inclus dans une sauvegarde simple.
 *
 * Clés : "target:<url>|<clientId>" (Client Secret d'une cible ; voir targetKey) ;
 *        "scn:<url>" (mot de passe de compte des scénarios).
 *
 * Sert aussi au chiffrement PAR MOT DE PASSE (sauvegardes protégées, partage d'une cible) :
 * PBKDF2-SHA256 (600 000 itérations, sel aléatoire) + AES-256-GCM.
 *
 * Toute modification d'un secret de cible est signalée à window.EnvAudit (historique + date de
 * modification de la cible) ; une écriture qui ne change pas la valeur n'est pas journalisée.
 * ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const bridge = window.vivapiSecrets || null;
  const LEGACY_STORE_KEY = 'vivapi_secrets_legacy';
  const KEY_URLS_HISTORY = 'validator_urls_history';
  const KEY_SCN_CREDS = 'validator_scenario_creds_by_url';

  const KDF_ITER = 600000;
  const KDF_ITER_MAX = 2000000;   // borne : un fichier forgé ne doit pas pouvoir figer l'application
  const AAD = new TextEncoder().encode('vivapi-secret-v1');

  // ── Encodage ──────────────────────────────────────────────────────
  const b64 = {
    enc(u8) { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); },
    dec(str) { return Uint8Array.from(atob(str), (c) => c.charCodeAt(0)); },
    encUrl(u8) { return b64.enc(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
    decUrl(str) { const p = str.replace(/-/g, '+').replace(/_/g, '/'); return b64.dec(p + '='.repeat((4 - (p.length % 4)) % 4)); },
  };

  // Clé d'une cible : URL normalisée (sans « / » final, minuscule) + Client ID. Deux cibles qui
  // partagent une URL mais pas leur Client ID ont ainsi chacune leur secret.
  const normUrl = (u) => String(u || '').trim().replace(/\/+$/, '').toLowerCase();
  const targetKey = (url, clientId) => `target:${normUrl(url)}|${String(clientId || '').trim()}`;

  // ── Chiffrement de repli (navigateur) ─ compatible avec les anciennes données d'index.html ──
  const LEGACY_PASSPHRASE = 'vivapi-validator-local-v1';
  async function legacyKey() {
    const enc = new TextEncoder();
    const base = await crypto.subtle.importKey('raw', enc.encode(LEGACY_PASSPHRASE), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: enc.encode('vivapi-salt'), iterations: 100000, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function legacyEncrypt(plain) {
    try {
      const key = await legacyKey();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain));
      return `${b64.enc(iv)}:${b64.enc(new Uint8Array(ct))}`;
    } catch { return null; }
  }
  async function legacyDecrypt(payload) {
    try {
      const [iv, ct] = String(payload).split(':');
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.dec(iv) }, await legacyKey(), b64.dec(ct));
      return new TextDecoder().decode(pt);
    } catch { return null; }
  }

  // ── Backends ──────────────────────────────────────────────────────
  let backend = null;   // 'safe' | 'legacy'

  async function detect() {
    if (backend) return backend;
    let ok = false;
    if (bridge) { try { ok = !!(await bridge.available()); } catch { ok = false; } }
    backend = ok ? 'safe' : 'legacy';
    return backend;
  }

  function legacyMap() { try { return JSON.parse(localStorage.getItem(LEGACY_STORE_KEY) || '{}') || {}; } catch { return {}; } }
  function legacySave(m) { try { localStorage.setItem(LEGACY_STORE_KEY, JSON.stringify(m)); } catch { /* ignore */ } }

  async function rawGet(key) {
    if ((await detect()) === 'safe') return bridge.get(key);
    const enc = legacyMap()[key];
    return enc ? legacyDecrypt(enc) : null;
  }
  async function rawSet(key, value) {
    if ((await detect()) === 'safe') return bridge.set(key, value);
    const enc = await legacyEncrypt(value);
    if (!enc) return false;
    const m = legacyMap(); m[key] = enc; legacySave(m);
    return true;
  }
  async function rawRemove(key) {
    if ((await detect()) === 'safe') return bridge.remove(key);
    const m = legacyMap();
    if (key in m) { delete m[key]; legacySave(m); }
    return true;
  }
  async function rawAll() {
    if ((await detect()) === 'safe') return bridge.all();
    const out = {};
    for (const [k, enc] of Object.entries(legacyMap())) {
      const v = await legacyDecrypt(enc);
      if (v) out[k] = v;
    }
    return out;
  }

  // ── Migration des anciens secrets (champs encSecret / encPassword du localStorage) ──
  // Idempotente : ne fait rien quand il n'y a plus d'ancien champ. Couvre aussi une sauvegarde
  // ancienne restaurée (elle recontient ces champs).
  async function migrate() {
    let moved = 0;
    try {
      const hist = JSON.parse(localStorage.getItem(KEY_URLS_HISTORY) || '[]');
      if (Array.isArray(hist)) {
        let changed = false;
        for (const e of hist) {
          if (!e || !e.encSecret) continue;
          const plain = await legacyDecrypt(e.encSecret);
          if (plain && e.targetUrl && (await rawSet(targetKey(e.targetUrl, e.clientId), plain))) moved++;
          delete e.encSecret; delete e.encEnv; changed = true;
        }
        if (changed) localStorage.setItem(KEY_URLS_HISTORY, JSON.stringify(hist));
      }
    } catch { /* ignore */ }
    try {
      const creds = JSON.parse(localStorage.getItem(KEY_SCN_CREDS) || '{}');
      let changed = false;
      for (const [url, e] of Object.entries(creds || {})) {
        if (!e || !e.encPassword) continue;
        const plain = await legacyDecrypt(e.encPassword);
        if (plain && (await rawSet('scn:' + url, plain))) moved++;
        delete e.encPassword; delete e.encEnv; changed = true;
      }
      if (changed) localStorage.setItem(KEY_SCN_CREDS, JSON.stringify(creds));
    } catch { /* ignore */ }
    return moved;
  }

  // Les accès publics attendent la détection du backend et la migration (un seul passage au chargement).
  let readyPromise = null;
  function ready() {
    if (!readyPromise) readyPromise = detect().then(migrate).catch(() => 0);
    return readyPromise;
  }

  // ── Accès publics ─────────────────────────────────────────────────
  const audit = (key, action) => {
    if (key.startsWith('target:') && window.EnvAudit && typeof window.EnvAudit.onSecret === 'function') {
      try { window.EnvAudit.onSecret(key, action); } catch { /* l'historique ne doit jamais empêcher d'enregistrer */ }
    }
  };

  async function set(key, value) {
    await ready();
    const prev = await rawGet(key);
    if (prev === value) return true;   // inchangé : ni écriture, ni historique
    const ok = await rawSet(key, value);
    if (ok) audit(key, prev === null || prev === undefined ? 'set' : 'changed');
    return ok;
  }
  async function remove(key) {
    await ready();
    const prev = await rawGet(key);
    if (prev === null || prev === undefined) return true;   // rien à supprimer
    const ok = await rawRemove(key);
    if (ok) audit(key, 'removed');
    return ok;
  }
  // Déplace un secret vers une nouvelle clé (cible dont l'URL ou le Client ID change) sans le journaliser
  // comme une modification de valeur.
  async function move(oldKey, newKey) {
    await ready();
    if (oldKey === newKey) return true;
    const v = await rawGet(oldKey);
    if (v === null || v === undefined) return false;
    if (!(await rawSet(newKey, v))) return false;
    await rawRemove(oldKey);
    return true;
  }

  // ── Chiffrement par mot de passe (sauvegardes protégées, partage) ──
  async function deriveKey(password, salt, iter) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base,
      { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  // Chiffre un objet JSON avec un mot de passe. Renvoie une enveloppe auto-décrite.
  async function seal(obj, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(password, salt, KDF_ITER);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, new TextEncoder().encode(JSON.stringify(obj)));
    return { v: 1, kdf: 'PBKDF2-SHA256', iter: KDF_ITER, salt: b64.enc(salt), iv: b64.enc(iv), ct: b64.enc(new Uint8Array(ct)) };
  }

  // Déchiffre une enveloppe. Lève Error('BAD_PASSWORD') si le mot de passe est faux ou le contenu altéré.
  async function open(env, password) {
    if (!env || env.v !== 1 || env.kdf !== 'PBKDF2-SHA256' || !env.salt || !env.iv || !env.ct) throw new Error('BAD_FORMAT');
    const iter = Number(env.iter);
    if (!Number.isInteger(iter) || iter < 100000 || iter > KDF_ITER_MAX) throw new Error('BAD_FORMAT');
    try {
      const key = await deriveKey(password, b64.dec(env.salt), iter);
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.dec(env.iv), additionalData: AAD }, key, b64.dec(env.ct));
      return JSON.parse(new TextDecoder().decode(pt));
    } catch { throw new Error('BAD_PASSWORD'); }
  }

  // Mot de passe de partage : 20 caractères tirés au hasard (~116 bits), sans caractères ambigus.
  function makePassphrase() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    const limit = 256 - (256 % alphabet.length);   // rejet : évite le biais du modulo
    let out = '';
    while (out.length < 20) {
      const buf = crypto.getRandomValues(new Uint8Array(32));
      for (const x of buf) { if (x < limit && out.length < 20) out += alphabet[x % alphabet.length]; }
    }
    return out.match(/.{5}/g).join('-');
  }

  // Bloc de partage : "VIVAPI-SHARE:1:<enveloppe JSON en base64url>"
  const SHARE_PREFIX = 'VIVAPI-SHARE:1:';
  const packBlock = (env) => SHARE_PREFIX + b64.encUrl(new TextEncoder().encode(JSON.stringify(env)));
  function unpackBlock(text) {
    const t = String(text || '').replace(/\s+/g, '');
    if (!t.startsWith(SHARE_PREFIX)) throw new Error('BAD_FORMAT');
    try { return JSON.parse(new TextDecoder().decode(b64.decUrl(t.slice(SHARE_PREFIX.length)))); } catch { throw new Error('BAD_FORMAT'); }
  }

  window.SecretStore = {
    ready,
    backend: async () => { await ready(); return backend; },
    isSecure: async () => { await ready(); return backend === 'safe'; },
    targetKey, normUrl,
    get: async (key) => { await ready(); return rawGet(key); },
    has: async (key) => { await ready(); const v = await rawGet(key); return v !== null && v !== undefined; },
    set, remove, move,
    all: async () => { await ready(); return rawAll(); },
    migrate,
    seal, open, makePassphrase, packBlock, unpackBlock,
  };

  ready();   // détection + migration dès le chargement de la page
})();
