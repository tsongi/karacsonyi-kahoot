'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { GameEngine } = require('./lib/engine');
const { generateQrSvg } = require('./lib/qr');

const PUBLIC_DIR = path.join(__dirname, 'public');
const EXPORTS_DIR = path.join(__dirname, 'exports');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.csv': 'text/csv; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
};

function isPrivateIPv4(ip) {
  if (ip.startsWith('192.168.')) return true;
  if (ip.startsWith('10.')) return true;
  const parts = ip.split('.').map(Number);
  return parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31;
}

const FAVICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
  + '<rect width="64" height="64" rx="14" fill="#0b2e26"/>'
  + '<polygon points="32,8 14,34 22,34 12,48 52,48 42,34 50,34" fill="#1e8a56"/>'
  + '<rect x="27" y="48" width="10" height="8" rx="2" fill="#8f4a24"/>'
  + '<circle cx="32" cy="9" r="4" fill="#f5c542"/>'
  + '<circle cx="26" cy="27" r="3" fill="#e21b3c"/>'
  + '<circle cx="38" cy="37" r="3" fill="#f5c542"/>'
  + '<circle cx="24" cy="41" r="3" fill="#f5c542"/>'
  + '</svg>';

function getLanIp() {
  const ifaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, list] of Object.entries(ifaces)) {
    if (!Array.isArray(list)) continue;
    const isVirtual = /^(utun|awdl|llw|bridge|gif|stf|anpi|ap|lo|docker|tun|tap|ppp|vbox|vmnet)/i.test(name);
    const isMacWifi = /^(en0|en1|en2)$/i.test(name);
    const isOtherLan = /^(en\d+|eth\d+|wlan\d+)$/i.test(name);

    for (const info of list) {
      if (!info || info.internal) continue;
      if (info.family !== 'IPv4' && info.family !== 4) continue;
      if (!info.address || info.address.startsWith('169.254.')) continue;

      const privateIp = isPrivateIPv4(info.address);
      let priority = 0;

      // Strongly prefer physical macOS Wi-Fi interfaces (en0/en1/en2) with RFC1918 LAN IPv4
      if (isMacWifi && privateIp) priority += 100;
      else if (isOtherLan && !isVirtual && privateIp) priority += 60;
      else if (!isVirtual && privateIp) priority += 40;
      else if (isMacWifi) priority += 20;
      else if (!isVirtual) priority += 10;

      // Within same tier, prefer en0 > en1 > en2 and 192.168.x.x
      if (/^en0$/i.test(name)) priority += 8;
      else if (/^en1$/i.test(name)) priority += 5;
      else if (/^en2$/i.test(name)) priority += 2;
      if (info.address.startsWith('192.168.')) priority += 4;
      else if (info.address.startsWith('10.')) priority += 2;

      candidates.push({ address: info.address, name, priority });
    }
  }

  if (candidates.length === 0) return '127.0.0.1';
  candidates.sort((a, b) => b.priority - a.priority);
  return candidates[0].address;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('Túl nagy kérés.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('Érvénytelen JSON objektum.'), { status: 400 }));
          return;
        }
        resolve(parsed);
      } catch (_) {
        reject(Object.assign(new Error('Hibás JSON formátum.'), { status: 400 }));
      }
    });
    req.on('error', err => reject(err));
  });
}

function serveFileSafe(res, baseDir, relPath, { attachment = false } = {}) {
  const resolvedBase = path.resolve(baseDir);
  const decoded = decodeURIComponent(relPath);
  const target = path.resolve(resolvedBase, decoded.replace(/^[/\\]+/, ''));

  if (target !== resolvedBase && !target.startsWith(resolvedBase + path.sep)) {
    sendJson(res, 403, { ok: false, error: 'Hozzáférés megtagadva.' });
    return;
  }

  fs.stat(target, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 - Nem található');
      return;
    }

    const ext = path.extname(target).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const headers = {
      'Content-Type': contentType,
      'Content-Length': stats.size,
      'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=60'
    };

    if (attachment || ext === '.xlsx' || ext === '.csv') {
      const fileName = path.basename(target).replace(/"/g, '');
      headers['Content-Disposition'] = `attachment; filename="${fileName}"`;
    }

    res.writeHead(200, headers);
    const stream = fs.createReadStream(target);
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
  });
}

function writeSseEvent(res, event, data) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch (_) {
    // Ignore broken socket writes; close listener handles cleanup
  }
}

function createServer(options = {}) {
  const port = Number(options.port != null ? options.port : (process.env.PORT || 3456));
  const host = options.host || process.env.HOST || '0.0.0.0';
  const lanIp = options.lanIp || getLanIp();

  const hostClients = new Set();
  const playerClients = new Map(); // playerId -> Set<res>

  let engine;

  function broadcast() {
    if (hostClients.size > 0) {
      const hostState = engine.getHostState();
      for (const res of hostClients) {
        writeSseEvent(res, 'state', hostState);
      }
    }
    for (const [playerId, resSet] of playerClients.entries()) {
      if (resSet.size === 0) continue;
      const pState = engine.getPlayerState(playerId);
      for (const res of resSet) {
        writeSseEvent(res, 'state', pState);
      }
    }
  }

  engine = new GameEngine({
    onChange: broadcast,
    pin: options.pin
  });

  const joinUrl = `http://${lanIp}:${port}/play?pin=${engine.pin}`;
  let qrSvg = '';
  try {
    qrSvg = generateQrSvg(joinUrl, { ecLevel: 'M', margin: 4, size: 280, fg: '#0b2e26', bg: '#ffffff' });
  } catch (err) {
    console.error('QR generation error:', err.message);
  }
  engine.setJoinInfo({ joinUrl, qrSvg, pin: engine.pin });

  const keepAliveTimer = setInterval(() => {
    for (const res of hostClients) {
      try { res.write(': ping\n\n'); } catch (_) {}
    }
    for (const resSet of playerClients.values()) {
      for (const res of resSet) {
        try { res.write(': ping\n\n'); } catch (_) {}
      }
    }
  }, 20000);
  if (keepAliveTimer.unref) keepAliveTimer.unref();

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    try {
      // --- API: Info ---
      if (method === 'GET' && pathname === '/api/info') {
        sendJson(res, 200, {
          pin: engine.pin,
          port,
          lanIp,
          joinUrl: engine.joinUrl,
          qrSvg: engine.qrSvg,
          totalAvailableQuestions: engine.allQuestions.length
        });
        return;
      }

      // --- API: SSE Events ---
      if (method === 'GET' && pathname === '/api/events') {
        const role = reqUrl.searchParams.get('role');

        if (role === 'host') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no'
          });
          res.flushHeaders();
          hostClients.add(res);
          writeSseEvent(res, 'state', engine.getHostState());

          req.on('close', () => {
            hostClients.delete(res);
          });
          return;
        }

        if (role === 'player') {
          const playerId = reqUrl.searchParams.get('playerId') || '';
          const token = reqUrl.searchParams.get('token') || '';
          const player = engine.verifyPlayerAuth(playerId, token);
          if (!player) {
            sendJson(res, 404, { ok: false, error: 'Érvénytelen játékos munkamenet.' });
            return;
          }

          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no'
          });
          res.flushHeaders();

          let resSet = playerClients.get(player.id);
          if (!resSet) {
            resSet = new Set();
            playerClients.set(player.id, resSet);
          }
          resSet.add(res);

          engine.setPlayerConnected(player.id, true);
          writeSseEvent(res, 'state', engine.getPlayerState(player.id));

          req.on('close', () => {
            const set = playerClients.get(player.id);
            if (set) {
              set.delete(res);
              if (set.size === 0) {
                playerClients.delete(player.id);
                engine.setPlayerConnected(player.id, false);
              }
            }
          });
          return;
        }

        sendJson(res, 400, { ok: false, error: 'Hiányzó vagy érvénytelen role paraméter.' });
        return;
      }

      // --- API: Player Join ---
      if (method === 'POST' && pathname === '/api/join') {
        const body = await readJsonBody(req);
        const result = engine.joinPlayer(body);
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      // --- API: Player Answer ---
      if (method === 'POST' && pathname === '/api/answer') {
        const body = await readJsonBody(req);
        const result = engine.submitAnswer(body.playerId, body.token, body.choiceIndex);
        if (!result.ok) {
          sendJson(res, result.error === 'Érvénytelen játékos munkamenet.' ? 404 : 400, result);
          return;
        }
        sendJson(res, 200, { ...result, state: engine.getPlayerState(body.playerId) });
        return;
      }

      // --- API: Host Controls ---
      if (method === 'POST' && pathname === '/api/host/config') {
        const body = await readJsonBody(req);
        const result = engine.updateConfig(body);
        sendJson(res, result.ok ? 200 : 400, { ...result, state: engine.getHostState() });
        return;
      }

      if (method === 'POST' && pathname === '/api/host/add-player') {
        const body = await readJsonBody(req);
        const result = Array.isArray(body.names)
          ? engine.addPlayers(body.names)
          : engine.addPlayer(body.name, body.avatar);
        sendJson(res, result.ok ? 200 : 400, { ...result, state: engine.getHostState() });
        return;
      }

      if (method === 'POST' && pathname === '/api/host/remove-player') {
        const body = await readJsonBody(req);
        const result = engine.removePlayer(body.playerId);
        sendJson(res, result.ok ? 200 : 404, { ...result, state: engine.getHostState() });
        return;
      }

      if (method === 'POST' && pathname === '/api/host/manual-answer') {
        const body = await readJsonBody(req);
        const result = engine.submitManualAnswer(body.playerId, body.choiceIndex);
        if (!result.ok) {
          sendJson(res, result.error === 'Nem található ilyen játékos.' ? 404 : 400, result);
          return;
        }
        sendJson(res, 200, { ...result, state: engine.getHostState() });
        return;
      }

      if (method === 'POST' && pathname === '/api/host/start') {
        const result = engine.startGame();
        sendJson(res, result.ok ? 200 : 400, { ...result, state: engine.getHostState() });
        return;
      }

      if (method === 'POST' && pathname === '/api/host/reveal') {
        const result = engine.reveal();
        sendJson(res, result.ok ? 200 : 400, { ...result, state: engine.getHostState() });
        return;
      }

      if (method === 'POST' && pathname === '/api/host/reassign-prize') {
        const body = await readJsonBody(req);
        const result = engine.reassignPrize(body.toPlayerId || null);
        sendJson(res, result.ok ? 200 : 400, { ...result, state: engine.getHostState() });
        return;
      }

      if (method === 'POST' && pathname === '/api/host/next') {
        const result = engine.next();
        sendJson(res, result.ok ? 200 : 400, { ...result, state: engine.getHostState() });
        return;
      }

      if (method === 'POST' && pathname === '/api/host/finish-early') {
        const result = engine.finishEarly();
        sendJson(res, result.ok ? 200 : 400, { ...result, state: engine.getHostState() });
        return;
      }

      if (method === 'POST' && pathname === '/api/host/reset') {
        const body = await readJsonBody(req);
        const result = engine.reset({ keepPlayers: Boolean(body.keepPlayers) });
        sendJson(res, result.ok ? 200 : 400, { ...result, state: engine.getHostState() });
        return;
      }

      // Unknown API route
      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { ok: false, error: 'Ismeretlen API végpont.' });
        return;
      }

      // --- Static Routes ---
      if (method === 'GET' || method === 'HEAD') {
        if (pathname === '/favicon.ico') {
          const buf = Buffer.from(FAVICON_SVG, 'utf8');
          res.writeHead(200, {
            'Content-Type': 'image/svg+xml; charset=utf-8',
            'Content-Length': buf.length,
            'Cache-Control': 'public, max-age=86400'
          });
          if (method === 'HEAD') res.end();
          else res.end(buf);
          return;
        }
        if (pathname === '/' || pathname === '/index.html') {
          serveFileSafe(res, PUBLIC_DIR, 'index.html');
          return;
        }
        if (pathname === '/play' || pathname === '/play/') {
          serveFileSafe(res, PUBLIC_DIR, 'play.html');
          return;
        }
        if (pathname.startsWith('/exports/')) {
          const rel = pathname.slice('/exports/'.length);
          serveFileSafe(res, EXPORTS_DIR, rel, { attachment: true });
          return;
        }
        serveFileSafe(res, PUBLIC_DIR, pathname.slice(1));
        return;
      }

      sendJson(res, 405, { ok: false, error: 'Nem engedélyezett metódus.' });
    } catch (err) {
      const status = err && Number.isInteger(err.status) ? err.status : 500;
      sendJson(res, status, { ok: false, error: (err && err.message) || 'Szerverhiba.' });
    }
  });

  server.on('close', () => {
    clearInterval(keepAliveTimer);
    engine.destroy();
  });

  return { server, engine, port, host, lanIp, joinUrl };
}

if (require.main === module) {
  const { server, port, host, lanIp, joinUrl, engine } = createServer();

  const shutdown = () => {
    engine.destroy();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  server.listen(port, host, () => {
    console.log('');
    console.log('  🎄 Karácsonyi Nagy Kvíz — Szerver elindult!');
    console.log(`  📺 Házigazda (TV):  http://localhost:${port}/`);
    console.log(`  📱 Telefon (Wi-Fi): ${joinUrl}`);
    console.log(`  🔑 JátékPIN:        ${engine.pin}`);
    console.log(`  🌐 LAN IP:          ${lanIp}`);
    console.log(`  🔌 Bind host:       ${host}:${port}`);
    console.log(`  ❓ Kérdések száma:  ${engine.allQuestions.length}`);
    console.log('');
  });
}

module.exports = { createServer, getLanIp };
