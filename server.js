'use strict';
// Servidor del portal de accesos. Sin dependencias: solo módulos de Node.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const PORT = Number(process.env.PORT) || 80;
const DATA_DIR = process.env.DATA_DIR || '/data';
const PASSWORD = process.env.ADMIN_PASSWORD || '';
const SESSION_HOURS = 12;
const MAX_LINKS = 200;
const MAX_ICON = 400 * 1024;        // caracteres del data URL
const MAX_BODY = 8 * 1024 * 1024;   // respaldo completo
const COOKIE = 'chq_session';

const LINKS_FILE = path.join(DATA_DIR, 'links.json');
const SECRET_FILE = path.join(DATA_DIR, '.secret');

fs.mkdirSync(DATA_DIR, { recursive: true });

/* ---------- Datos ---------- */
let links = [];
try {
  const v = JSON.parse(fs.readFileSync(LINKS_FILE, 'utf8'));
  if (Array.isArray(v)) links = v;
} catch (e) {
  if (e.code !== 'ENOENT') {
    // No arrancar sobre un archivo dañado: el siguiente guardado lo borraría.
    console.error('No se pudo leer ' + LINKS_FILE + ': ' + e.message);
    process.exit(1);
  }
}
function persist() {
  const tmp = LINKS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(links));
  fs.renameSync(tmp, LINKS_FILE);
}

/* ---------- Sesión ---------- */
let secret;
try { secret = fs.readFileSync(SECRET_FILE); }
catch { secret = crypto.randomBytes(32); fs.writeFileSync(SECRET_FILE, secret, { mode: 0o600 }); }
// La clave entra en la firma: cambiarla cierra todas las sesiones.
const signKey = crypto.createHmac('sha256', secret).update(PASSWORD).digest();
const sign = exp => crypto.createHmac('sha256', signKey).update(String(exp)).digest('hex');

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}
function newToken() {
  const exp = Date.now() + SESSION_HOURS * 3600e3;
  return exp + '.' + sign(exp);
}
function isAdmin(req) {
  if (!PASSWORD) return false;
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || !(Number(exp) > Date.now())) return false;
  return safeEqual(sig, sign(exp));
}
function cookie(req, value, maxAge) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

/* ---------- Límite de intentos de clave ---------- */
const WINDOW = 15 * 60e3, MAX_FAILS = 8, MAX_FAILS_GLOBAL = 200;
const fails = new Map();
let globalFails = { n: 0, reset: 0 };
function clientIp(req) {
  // Tras el proxy de Dokploy la IP real es la última que el proxy añade.
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  return xff.pop() || req.socket.remoteAddress || '?';
}
function blocked(ip) {
  const now = Date.now();
  if (globalFails.reset < now) globalFails = { n: 0, reset: now + WINDOW };
  const f = fails.get(ip);
  if (f && f.reset < now) fails.delete(ip);
  return globalFails.n >= MAX_FAILS_GLOBAL || (fails.get(ip)?.n || 0) >= MAX_FAILS;
}
function noteFail(ip) {
  const f = fails.get(ip) || { n: 0, reset: Date.now() + WINDOW };
  f.n++; fails.set(ip, f); globalFails.n++;
  if (fails.size > 5000) fails.clear();
}

/* ---------- Validación ---------- */
function cleanLink(raw) {
  if (!raw || typeof raw !== 'object') return { error: 'Datos inválidos.' };
  let s = String(raw.url || '').trim();
  if (s && !/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  let url;
  try { url = new URL(s); } catch { return { error: 'El link no es válido.' }; }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) return { error: 'El link no es válido.' };
  const icon = typeof raw.icon === 'string' ? raw.icon : '';
  if (!/^data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/i.test(icon)) return { error: 'Falta el icono.' };
  if (icon.length > MAX_ICON) return { error: 'El icono pesa demasiado. Usa una imagen más liviana.' };
  return { link: { url: url.href, name: String(raw.name || '').trim().slice(0, 40), icon } };
}
const newId = () => crypto.randomBytes(8).toString('hex');

/* ---------- HTTP ---------- */
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};
function json(res, status, body, extra) {
  res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...extra });
  res.end(JSON.stringify(body));
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return reject({ status: 415, error: 'Formato no admitido.' });
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject({ status: 413, error: 'Demasiados datos.' }); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject({ status: 400, error: 'Datos inválidos.' }); }
    });
    req.on('error', () => reject({ status: 400, error: 'Datos inválidos.' }));
  });
}

const INDEX = fs.readFileSync(path.join(__dirname, 'index.html'));
const INDEX_GZ = zlib.gzipSync(INDEX);
function sendIndex(req, res) {
  const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  res.writeHead(200, {
    ...HEADERS, 'Cache-Control': 'no-cache', 'Vary': 'Accept-Encoding',
    'Content-Type': 'text/html; charset=utf-8',
    ...(gz ? { 'Content-Encoding': 'gzip' } : {}),
  });
  res.end(req.method === 'HEAD' ? undefined : gz ? INDEX_GZ : INDEX);
}

async function api(req, res, route) {
  const m = req.method;

  if (route === 'links' && m === 'GET') return json(res, 200, links);
  if (route === 'session' && m === 'GET') return json(res, 200, { admin: isAdmin(req), configured: !!PASSWORD });

  if (route === 'login' && m === 'POST') {
    if (!PASSWORD) return json(res, 503, { error: 'Falta definir ADMIN_PASSWORD en el servidor.' });
    const ip = clientIp(req);
    if (blocked(ip)) return json(res, 429, { error: 'Demasiados intentos. Espera 15 minutos.' });
    const body = await readJson(req);
    if (typeof body.password !== 'string' || !safeEqual(body.password, PASSWORD)) {
      noteFail(ip);
      return json(res, 401, { error: 'Clave incorrecta.' });
    }
    fails.delete(ip);
    return json(res, 200, { admin: true }, { 'Set-Cookie': cookie(req, newToken(), SESSION_HOURS * 3600) });
  }
  if (route === 'logout' && m === 'POST') return json(res, 200, { admin: false }, { 'Set-Cookie': cookie(req, '', 0) });

  // De aquí en adelante todo exige sesión de admin.
  const idMatch = route.match(/^links\/([a-f0-9]{1,32})$/);
  const isWrite = (route === 'links' && (m === 'POST' || m === 'PUT')) || (idMatch && (m === 'PUT' || m === 'DELETE'));
  if (!isWrite) return json(res, 404, { error: 'No existe.' });
  if (!isAdmin(req)) return json(res, 401, { error: 'Tu sesión venció. Entra de nuevo.' });

  if (idMatch && m === 'DELETE') {
    links = links.filter(l => l.id !== idMatch[1]);
    persist();
    return json(res, 200, links);
  }

  const body = await readJson(req);

  if (route === 'links' && m === 'PUT') { // reemplazar todo (cargar respaldo)
    if (!Array.isArray(body.links) || body.links.length > MAX_LINKS) return json(res, 400, { error: 'Respaldo inválido.' });
    const next = [];
    for (const raw of body.links) {
      const { link } = cleanLink(raw);
      if (link) next.push({ id: newId(), ...link });
    }
    if (!next.length) return json(res, 400, { error: 'El respaldo no tiene accesos válidos.' });
    links = next; persist();
    return json(res, 200, links);
  }

  const { link, error } = cleanLink(body);
  if (error) return json(res, 400, { error });

  if (idMatch) {
    if (!links.some(l => l.id === idMatch[1])) return json(res, 404, { error: 'Ese acceso ya no existe.' });
    links = links.map(l => l.id === idMatch[1] ? { id: l.id, ...link } : l);
  } else {
    if (links.length >= MAX_LINKS) return json(res, 400, { error: 'Llegaste al máximo de accesos.' });
    links = [...links, { id: newId(), ...link }];
  }
  persist();
  return json(res, 200, links);
}

http.createServer((req, res) => {
  const pathname = (req.url || '/').split('?')[0];
  if (pathname.startsWith('/api/')) {
    api(req, res, pathname.slice(5)).catch(e => {
      if (res.headersSent) return res.end();
      if (e && e.status) return json(res, e.status, { error: e.error });
      console.error(e);
      json(res, 500, { error: 'Error del servidor.' });
    });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Método no permitido.' });
  sendIndex(req, res);
}).listen(PORT, () => {
  console.log(`Portal en el puerto ${PORT}. Datos en ${DATA_DIR}. Accesos: ${links.length}.`);
  if (!PASSWORD) console.warn('AVISO: falta ADMIN_PASSWORD; el admin está desactivado.');
});

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
