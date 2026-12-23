import { GameError, act, createRoom, form, joinRoom, randomCode, restoreRoom, state, submitForm } from './game.mjs';
import { networkInterfaces } from 'node:os';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const assets = new Map([
  ['/index.html', 'text/html; charset=utf-8'],
  ['/style.css', 'text/css; charset=utf-8'],
  ...['app', 'game', 'preparation', 'qr', 'ui'].map(name => ['/' + name + '.js', 'text/javascript; charset=utf-8']),
  ...['logo', 'friends'].map(name => ['/' + name + '.svg', 'image/svg+xml']),
  ['/preview.png', 'image/png'],
  ...['GolosText-Regular', 'GolosText-Bold', 'Unbounded-ExtraBold'].map(name => ['/fonts/' + name + '.ttf', 'font/ttf']),
  ...['GolosText', 'Unbounded'].map(name => ['/fonts/LICENSE-' + name + '.txt', 'text/plain; charset=utf-8']),
]);

function reply(res, status, value) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  res.end(JSON.stringify(value));
}

async function serveFile(req, res, path, guest = false) {
  if (path === '/' || /^\/(?:screen|host|room)\/[a-z\d]+\/?$/i.test(path)) path = '/index.html';
  const type = assets.get(path);
  if (!type) throw new GameError('Страница не найдена.', 404);
  let file;
  try {
    file = await readFile(join(root, 'public', path));
  } catch (error) {
    if (error.code === 'ENOENT') throw new GameError('Файл не найден.', 404);
    throw error;
  }
  if (guest && path === '/index.html') {
    file = Buffer.from(file.toString().replace('<body>', '<body data-guest>'));
  }
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': file.length,
    'Cache-Control': 'no-cache',
  });
  res.end(req.method === 'HEAD' ? undefined : file);
}

async function readJson(req, publicUrl) {
  const { origin, host } = req.headers;
  if (origin && origin !== (publicUrl || 'http://' + host)) {
    throw new GameError('Откройте игру по ссылке ведущего.', 403);
  }
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new GameError('Нужны данные в формате JSON.', 415);
  }
  const maxBytes = 65536;
  if (Number(req.headers['content-length']) > maxBytes) {
    req.resume();
    throw new GameError('Слишком много данных.', 413);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new GameError('Слишком много данных.', 413);
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new GameError('Не удалось прочитать данные.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new GameError('Не удалось прочитать данные.');
  }
  return body;
}

function localAddress(allowOther = true) {
  const lans = [];
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    for (const { family, internal, address } of addresses) {
      if (family === 'IPv4' && !internal &&
          /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address)) {
        if (/^(en|wl|eth|Wi-Fi)/i.test(name)) return address;
        lans.push(address);
      }
    }
  }
  return allowOther ? lans[0] : undefined;
}

function inviteBase(req, publicUrl, lan) {
  if (publicUrl) return publicUrl;
  const url = new URL('http://' + req.headers.host);
  if (lan && ['127.0.0.1', 'localhost', '0.0.0.0'].includes(url.hostname)) url.hostname = lan;
  return url.origin;
}

function openStore(dataDir) {
  const memory = dataDir === ':memory:';
  if (!memory) mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(memory ? ':memory:' : join(dataDir, 'rooms.sqlite'));
  db.exec(`
    PRAGMA busy_timeout = 2500;
    CREATE TABLE IF NOT EXISTS rooms(code TEXT PRIMARY KEY, payload TEXT NOT NULL);
  `);
  const select = db.prepare('SELECT payload FROM rooms WHERE code = ?');
  const insert = db.prepare('INSERT INTO rooms (code, payload) VALUES (?, ?)');
  const update = db.prepare('UPDATE rooms SET payload = ? WHERE code = ?');

  function execute(path, body, base) {
    if (path === '/api/create') {
      let code;
      do { code = randomCode(); } while (select.get(code));
      const { room, token } = createRoom(code, body);
      insert.run(code, JSON.stringify(room));
      return { code, token };
    }
    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    const record = /^[A-Z]{5}$/.test(code) && select.get(code);
    if (!record) throw new GameError('Комната не найдена. Проверьте код.', 404);
    const room = restoreRoom(JSON.parse(record.payload));
    if (path === '/api/form') return form(room);
    const joinUrl = base + '/room/' + code;
    if (path === '/api/state') return state(room, body.token, joinUrl);

    let result;
    if (path === '/api/join') {
      result = { code, token: joinRoom(room, body) };
    } else if (path === '/api/submit') {
      const count = room.players.length;
      result = { code, token: submitForm(room, body) };
      if (count === room.players.length) return result;
    } else {
      act(room, body.token, body);
      result = state(room, body.token, joinUrl);
    }
    update.run(JSON.stringify(room), code);
    return result;
  }

  return {
    request(path, body, base) {
      if (path === '/api/state' || path === '/api/form') return execute(path, body, base);
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = execute(path, body, base);
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => db.close(),
  };
}

// The Mac keeps its original local URL and host session. Only rooms explicitly
// shared in this process can be reached through the player-only interface.
function phoneAccess(address, handle) {
  let listener, base, starting;
  const rooms = new Map();
  function stop() {
    for (const timeout of rooms.values()) clearTimeout(timeout);
    rooms.clear();
    listener?.close();
    listener?.closeAllConnections();
    listener = base = undefined;
  }
  function disable(code) {
    clearTimeout(rooms.get(code));
    if (rooms.delete(code) && !rooms.size) stop();
  }
  async function start(port) {
    const ip = address();
    if (!ip) throw new GameError('Подключите компьютер к домашней сети Wi-Fi и попробуйте ещё раз.', 409);
    listener = createServer((req, res) => handle(req, res, true));
    try {
      // Reuse the port on a different interface. Loopback-only tests need a free port.
      listener.listen(ip === '127.0.0.1' ? 0 : port, ip);
      await once(listener, 'listening');
      base = 'http://' + ip + ':' + listener.address().port;
    } catch {
      stop();
      throw new GameError('Не удалось открыть вход по Wi-Fi. Проверьте сеть и доступ для Node.js.', 409);
    }
  }
  return {
    stop,
    url: code => rooms.has(code) ? base : undefined,
    finished(code) {
      if (rooms.has(code) && !rooms.get(code)) {
        rooms.set(code, setTimeout(() => disable(code), 5 * 60_000).unref());
      }
    },
    async set(code, enabled, port) {
      if (enabled) {
        if (!base) {
          starting ??= start(port).finally(() => { starting = undefined; });
          await starting;
        }
        if (!rooms.has(code)) rooms.set(code, null);
      } else disable(code);
    },
  };
}

// Only the short-lived ticket goes in a private QR code. There is no ticket
// in the room snapshot, and the original player session remains valid.
function deviceTransfers(store) {
  const pending = new Map();
  const lifetime = 5 * 60_000;
  function discard(ticket) {
    clearTimeout(pending.get(ticket)?.timer);
    pending.delete(ticket);
  }
  function checkPlayer(code, token) {
    const snapshot = store.request('/api/state', { code, token }, '');
    if (snapshot.role !== 'player') throw new GameError('Эта ссылка доступна только игроку.', 403);
    if (snapshot.phase === 'finished') throw new GameError('Игра уже закончилась.', 409);
    const player = snapshot.players.find(p => p.id === snapshot.me.id);
    if (!player?.ready) throw new GameError('Сначала отправьте анкету.', 409);
    return player.id;
  }
  return {
    issue(code, token) {
      const playerId = checkPlayer(code, token);
      for (const [ticket, row] of pending) {
        if (row.code === code && row.playerId === playerId) discard(ticket);
      }
      const ticket = randomBytes(24).toString('base64url');
      const timer = setTimeout(() => discard(ticket), lifetime).unref();
      pending.set(ticket, { code, playerId, token, timer, expires: Date.now() + lifetime });
      return { ticket };
    },
    redeem(code, ticket) {
      const row = pending.get(ticket);
      const invalid = new GameError('Ссылка недействительна. Создайте новую на первом устройстве.', 409);
      if (!row || row.code !== code) throw invalid;
      discard(ticket);
      if (row.expires <= Date.now()) throw invalid;
      try {
        if (checkPlayer(code, row.token) !== row.playerId) throw invalid;
      } catch (error) {
        if (error.status === 401 || error.status === 404) throw invalid;
        throw error;
      }
      return { code, token: row.token };
    },
    close() {
      for (const ticket of pending.keys()) discard(ticket);
    },
  };
}

// Use the socket peer, never a forwarding header supplied by a client.
// Behind a reverse proxy this budget is shared. Keep already active rooms
// reachable across the minute boundary even if new lookups are paused.
export function requestLimits(publicMode) {
  let minute, current = new Map(), previous = new Map();
  return (ip, path, code, run) => {
    if (!publicMode && path !== '/api/create') return run();
    const now = Math.floor(Date.now() / 60_000);
    if (minute !== now) {
      previous = now === minute + 1 ? current : new Map();
      current = new Map();
      minute = now;
    }
    if (!current.has(ip)) current.set(ip, { creates: 0, misses: 0, active: new Set() });
    const budget = current.get(ip);
    if (path === '/api/create') {
      if (budget.creates >= 60) throw new GameError('Слишком много новых комнат. Попробуйте через минуту.', 429);
      budget.creates++;
    } else if (budget.misses >= 60 && !budget.active.has(code) && !previous.get(ip)?.active.has(code)) {
      throw new GameError('Слишком много неверных кодов. Попробуйте через минуту.', 429);
    }
    try {
      const result = run();
      if (publicMode) budget.active.add(result.code || code);
      return result;
    } catch (error) {
      if (error.status === 404) budget.misses++;
      throw error;
    }
  };
}

export function gameServer({
  host = '127.0.0.1', dataDir = join(root, 'data'), publicUrl = '', wifiAddress = () => localAddress(false),
} = {}) {
  if (publicUrl) {
    const url = new URL(publicUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.href !== url.origin + '/') {
      throw new Error('PUBLIC_URL должен содержать только протокол, домен и порт.');
    }
    publicUrl = url.origin;
  }
  const store = openStore(dataDir);
  const transfers = deviceTransfers(store);
  const lan = host === '0.0.0.0' && !publicUrl && localAddress();
  const limited = requestLimits(Boolean(publicUrl));
  const wifi = !publicUrl && host === '127.0.0.1' ? phoneAccess(wifiAddress, handle) : null;
  const server = createServer({ headersTimeout: 15_000, requestTimeout: 30_000 }, handle);
  async function handle(req, res, guest = false) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'");
    const path = req.url.split('?')[0];
    try {
      if (req.method === 'GET' || req.method === 'HEAD') return await serveFile(req, res, path, guest);
      if (req.method !== 'POST' || !/^\/api\/(?:create|join|form|submit|transfer|redeem|action|state|wifi)$/.test(path)) {
        throw new GameError('Страница не найдена.', 404);
      }
      const body = await readJson(req, publicUrl);
      const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
      const shared = wifi?.url(code);
      if (guest && (!shared || 'http://' + req.headers.host !== shared ||
          path === '/api/create' || path === '/api/wifi')) {
        throw new GameError('Вход по Wi-Fi закрыт. Попросите ведущего включить его для этой комнаты.', 403);
      }
      const local = !guest && wifi && req.socket.remoteAddress === '127.0.0.1' &&
        ['127.0.0.1', 'localhost'].some(h => req.headers.host === h + ':' + server.address().port);
      const base = shared || inviteBase(req, publicUrl, lan);
      if (path === '/api/wifi') {
        if (!local || !req.headers.origin || typeof body.enabled !== 'boolean') {
          throw new GameError('Управляйте подключением с компьютера ведущего.', 403);
        }
        const admin = store.request('/api/state', body, base);
        if (admin.role !== 'host' || admin.demo) throw new GameError('Нужны права ведущего обычной игры.', 403);
        if (body.enabled && admin.phase === 'finished') throw new GameError('Игра уже закончилась.', 409);
        await wifi.set(code, body.enabled, server.address().port);
        return reply(res, 200, { enabled: !!wifi.url(code) });
      }
      if (guest && path === '/api/action' && body.token && store.request('/api/state', body, base).role === 'host') {
        throw new GameError('Управляйте игрой с компьютера ведущего.', 403);
      }
      const result = limited(req.socket.remoteAddress, path, code, () => {
        if (path === '/api/transfer') return transfers.issue(code, body.token);
        if (path === '/api/redeem') return transfers.redeem(code, body.ticket);
        return store.request(path, body, base);
      });
      if (guest && result.role === 'host') throw new GameError('Управляйте игрой с компьютера ведущего.', 403);
      if (shared && result.phase === 'finished') wifi.finished(code);
      if (local && result.role === 'host' && !result.demo) result.wifi = !!shared;
      reply(res, 200, result);
    } catch (error) {
      if (error.status === 429) res.setHeader('Retry-After', String(60 - Math.floor(Date.now() / 1000) % 60));
      if (error instanceof GameError) return reply(res, error.status, { error: error.message });
      console.error('Ошибка сервера:', error.code || error.name);
      reply(res, 500, { error: 'Ошибка сервера. Попробуйте ещё раз.' });
    }
  }
  server.once('close', () => { wifi?.stop(); transfers.close(); store.close(); });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { HOST: host = '127.0.0.1', PORT: port = '3210', DATA_DIR: dataDir, PUBLIC_URL: publicUrl } = process.env;
  const server = gameServer({ host, dataDir, publicUrl });
  server.listen(Number(port), host, () => {
    const local = host === '0.0.0.0' ? 'localhost' : host;
    console.log(`Вот ты кто!  http://${local}:${server.address().port}/`);
    if (host === '0.0.0.0' && !publicUrl && localAddress()) {
      console.log(`В локальной сети  http://${localAddress()}:${server.address().port}/`);
    }
  });
}
