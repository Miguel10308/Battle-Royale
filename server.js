/* =============================================================================
   ÚLTIMA QUEDA — FASE 3 (servidor)
   Evolução do servidor da FASE 2 preservando contas, auth, owner, save e
   placar. Novidades:
     • Anti-cheat em camadas: sanitização + guarda de progresso (delta) +
       LEDGER DE PARTIDAS (o servidor calcula RP/XP/moedas e grava o
       histórico validado) + deduplicação + registro de eventos de segurança.
     • Amizades com presença (online/offline) e pedidos.
     • Squads até4: convite/aceite/pronto/líder/transferência/início de
       partida com reconhecimento no servidor e proteção contra duas
       partidas simultâneas.
     • Chat persistente em PostgreSQL (dm, squad, partida) com paginação,
       validação e limite de spam.
   ========================================================================== */
const express = require('express');
const http = require('http');
const { ExpressPeerServer } = require('peer');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
const OWNER_USERNAME = String(process.env.OWNER_USERNAME || 'Cirilo').trim().toLowerCase();
const pool = process.env.DATABASE_URL ? new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined,
  max: 5,
  idleTimeoutMillis: 30000
}) : null;

app.disable('x-powered-by');

/* CORS: origens locais, origens CrazyGames e allowlist opcional do Render.
   CORS_ORIGINS aceita uma lista separada por vírgulas para domínios adicionais. */
const uqConfiguredOrigins = new Set(
  String(process.env.CORS_ORIGINS || '').split(',').map(v => v.trim()).filter(Boolean)
);
const uqLocalOrigins = new Set([
  'http://127.0.0.1:8082',
  'http://localhost:8082'
]);
function uqOriginAllowed(origin) {
  if (!origin) return true;
  if (uqConfiguredOrigins.has(origin) || uqLocalOrigins.has(origin)) return true;
  if (/^https:\/\/([a-z0-9-]+\.)*crazygames\.com$/i.test(origin)) return true;
  if (origin === 'capacitor://app.crazygames.com') return true;
  return false;
}
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (uqOriginAllowed(origin)) {
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
  }
  if (req.method === 'OPTIONS') return res.sendStatus(403);
  return res.status(403).json({ error: 'Origem não autorizada.' });
});
app.use(express.json({ limit: '256kb' }));
app.use('/peerjs', ExpressPeerServer(server, { proxied: true, debug: false }));

const requireDatabase = (_req, res, next) => {
  if (!pool) return res.status(503).json({ error: 'Banco de dados ainda não configurado no Render.' });
  if (!JWT_SECRET) return res.status(503).json({ error: 'JWT_SECRET ainda não configurado no Render.' });
  next();
};

/* =========================== utilitários ================================= */
const nInt = (v, min, max, def) => { const x = Number(v); return Number.isFinite(x) ? Math.min(max, Math.max(min, Math.trunc(x))) : def; };

/* Dia do evento em horário de Brasília (sem DST desde2019) — espelha o cliente. */
const diaNum = () => Math.floor((Date.now() - 180 * 60000) / 864e5);

/* Mesmos7 eventos do cliente (mesma ordem = mesmo evento do dia). */
const EVENTOS = [
  { rp: 1.2 }, { xp: 1.5 }, { xp: 1.3 }, { rp: 1.3 }, { moedas: 1.5 }, { rp: 1.25, xp: 1.1 }, { moedas: 1.5, xp: 1.1 }
];
const eventoServidor = () => EVENTOS[((diaNum() % EVENTOS.length) + EVENTOS.length) % EVENTOS.length];

/* Patentes (mesmos mínimos do cliente). */
const RP_MIN = [0, 80, 160, 260, 340, 420, 540, 630, 720, 810, 950, 1050, 1150, 1250, 1420, 1520, 1620, 1720, 1820, 2000, 2150, 2300, 2500];
const indicePatente = pts => { let i = 0; RP_MIN.forEach((m, k) => { if (pts >= m) i = k; }); return i; };

/* Cálculo de RP autoritativo (espelha calcularPontos do cliente). */
function calcularPontosServidor(rpAtual, pos, abates, capas, totalJogadores, dif, ranquear) {
  if (!ranquear) return 0;
  const tabela = [0, 50, 35, 25, 15, 12, 8, 0, 0, -5, -10, -15, -20];
  pos = Math.max(1, Math.ceil(pos * 12 / Math.max(12, totalJogadores)));
  let base = tabela[pos] || 0;
  const idx = indicePatente(rpAtual);
  if (base < 0) base = Math.round(base * (1 + Math.min(idx, 14) * .07));
  if (base > 0) base = Math.round(base * ({ facil: .7, normal: 1, dificil: 1.25 }[dif] || 1));
  const ev = eventoServidor();
  if (ev.rp && base > 0) base = Math.round(base * ev.rp);
  return base + abates * 2 + capas * 1;
}

function calcularXpServidor(pos, abates, capas, venceu, xp2Pendente) {
  let xp = 20 + abates * 10 + capas * 4 + Math.max(0, 13 - pos) * 3 + (venceu ? 50 : 0);
  const ev = eventoServidor();
  if (ev.xp) xp = Math.max(1, Math.round(xp * ev.xp));
  if (xp2Pendente) xp *= 2;
  return xp;
}

function calcularMoedasServidor(abates, venceu) {
  let m = 5 + abates * 2 + (venceu ? 25 : 0);
  const ev = eventoServidor();
  if (ev.moedas) m = Math.max(1, Math.round(m * ev.moedas));
  const dia = new Date().getDay();
  if (dia === 0 || dia === 6) m = Math.round(m * 1.5);   // fim de semana +50%
  return m;
}

/* ======================= registro de segurança =========================== */
async function regEvento(playerId, kind, detail) {
  if (!pool) return;
  try {
    await pool.query('INSERT INTO security_events (player_id, kind, detail) VALUES ($1,$2,$3)',
      [playerId ? String(playerId) : null, kind, JSON.stringify(detail || {})]);
  } catch (e) { console.error('security log:', e.message); }
}

/* Limite de requisições por usuário (balde de tokens). */
const buckets = new Map();
function limiter(nome, max, janelaMs) {
  return (req, res, next) => {
    const quem = req.user ? 'u' + req.user.id : 'ip' + req.ip;
    const chave = nome + ':' + quem;
    const agora = Date.now();
    let b = buckets.get(chave);
    if (!b || agora - b.inicio > janelaMs) { b = { inicio: agora, n: 0 }; buckets.set(chave, b); }
    b.n++;
    if (b.n > max) {
      if (b.n === max + 1) regEvento(req.user && req.user.id, 'rate_limit', { rota: nome }).catch(() => {});
      return res.status(429).json({ error: 'Muitas requisições. Aguarde um instante.' });
    }
    next();
  };
}

/* ============================ banco ====================================== */
async function initDatabase() {
  if (!pool) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS players (
    id BIGSERIAL PRIMARY KEY,
    username VARCHAR(18) NOT NULL,
    username_norm VARCHAR(18) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role VARCHAR(12) NOT NULL DEFAULT 'player' CHECK (role IN ('player','owner')),
    game_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_banned BOOLEAN NOT NULL DEFAULT FALSE,
    is_verified BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query('ALTER TABLE players ADD COLUMN IF NOT EXISTS is_banned BOOLEAN NOT NULL DEFAULT FALSE');
  await pool.query('ALTER TABLE players ADD COLUMN IF NOT EXISTS is_verified BOOLEAN NOT NULL DEFAULT FALSE');
  await pool.query("UPDATE players SET is_verified = TRUE WHERE role = 'owner' AND is_verified = FALSE");
  await pool.query('ALTER TABLE players ADD COLUMN IF NOT EXISTS last_seen TIMESTAMPTZ');
  await pool.query('ALTER TABLE players ADD COLUMN IF NOT EXISTS current_match_id BIGINT');
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS players_single_owner ON players (role) WHERE role = 'owner'");

  await pool.query(`CREATE TABLE IF NOT EXISTS friends (
    id BIGSERIAL PRIMARY KEY,
    a_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    b_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    status VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted')),
    requested_by BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (a_id, b_id),
    CHECK (a_id < b_id)
  )`);

  await pool.query(`CREATE TABLE IF NOT EXISTS squads (
    id BIGSERIAL PRIMARY KEY,
    code VARCHAR(6) NOT NULL UNIQUE,
    leader_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    state VARCHAR(16) NOT NULL DEFAULT 'lobby' CHECK (state IN ('lobby','in_match')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS squad_members (
    squad_id BIGINT NOT NULL REFERENCES squads(id) ON DELETE CASCADE,
    player_id BIGINT NOT NULL UNIQUE REFERENCES players(id) ON DELETE CASCADE,
    ready BOOLEAN NOT NULL DEFAULT FALSE,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (squad_id, player_id)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS squad_invites (
    id BIGSERIAL PRIMARY KEY,
    squad_id BIGINT NOT NULL REFERENCES squads(id) ON DELETE CASCADE,
    to_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    from_id BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (squad_id, to_id)
  )`);

  await pool.query(`CREATE TABLE IF NOT EXISTS matches (
    id BIGSERIAL PRIMARY KEY,
    codigo VARCHAR(8) NOT NULL,
    host_id BIGINT NOT NULL,
    squad_id BIGINT,
    modo VARCHAR(16) NOT NULL DEFAULT 'br',
    mapa VARCHAR(24) NOT NULL DEFAULT 'vale',
    dif VARCHAR(12) NOT NULL DEFAULT 'normal',
    ranquear BOOLEAN NOT NULL DEFAULT TRUE,
    max_players INT NOT NULL DEFAULT 16,
    state VARCHAR(16) NOT NULL DEFAULT 'open' CHECK (state IN ('open','started','closed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    closed_at TIMESTAMPTZ
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS matches_codigo ON matches (codigo)');
  await pool.query(`CREATE TABLE IF NOT EXISTS match_players (
    match_id BIGINT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    is_host BOOLEAN NOT NULL DEFAULT FALSE,
    result JSONB,
    rp_awarded INT NOT NULL DEFAULT 0,
    xp_awarded INT NOT NULL DEFAULT 0,
    coins_awarded INT NOT NULL DEFAULT 0,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (match_id, player_id)
  )`);

  await pool.query(`CREATE TABLE IF NOT EXISTS messages (
    id BIGSERIAL PRIMARY KEY,
    ch VARCHAR(48) NOT NULL,
    sender_id BIGINT NOT NULL,
    sender_name VARCHAR(18) NOT NULL,
    body VARCHAR(240) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS messages_ch_id ON messages (ch, id DESC)');

  await pool.query(`CREATE TABLE IF NOT EXISTS security_events (
    id BIGSERIAL PRIMARY KEY,
    player_id BIGINT,
    kind VARCHAR(40) NOT NULL,
    detail JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS security_events_kind ON security_events (kind, id DESC)');
}

function issueToken(player) {
  return jwt.sign({ sub: String(player.id) }, JWT_SECRET, { expiresIn: '7d' });
}

/* Presença: atualiza last_seen no máximo1x/45s por usuário (fire-and-forget). */
function tocarPresenca(id) {
  if (!pool) return;
  pool.query("UPDATE players SET last_seen = NOW() WHERE id = $1 AND (last_seen IS NULL OR last_seen < NOW() - INTERVAL '45 seconds')", [id]).catch(() => {});
}

async function auth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return res.status(401).json({ error: 'Entre na sua conta para continuar.' });
    const decoded = jwt.verify(token, JWT_SECRET);
    const result = await pool.query('SELECT id, username, role, is_banned, is_verified FROM players WHERE id = $1', [decoded.sub]);
    const player = result.rows[0];
    if (!player || player.is_banned) return res.status(401).json({ error: 'Sessão inválida ou conta indisponível.' });
    req.user = { id: String(player.id), username: player.username, role: player.role, is_verified: !!player.is_verified || player.role === 'owner' };
    tocarPresenca(req.user.id);
    next();
  } catch (_e) {
    res.status(401).json({ error: 'Sessão inválida ou expirada. Entre novamente.' });
  }
}

function ownerOnly(req, res, next) {
  if (!req.user || req.user.role !== 'owner') return res.status(403).json({ error: 'Acesso permitido somente à conta do proprietário.' });
  next();
}

const attempts = new Map();
function authRateLimit(req, res, next) {
  const key = req.ip;
  const now = Date.now();
  const entry = attempts.get(key) || { count: 0, start: now };
  if (now - entry.start > 10 * 60 * 1000) { entry.count = 0; entry.start = now; }
  entry.count++;
  attempts.set(key, entry);
  if (entry.count > 30) return res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
  next();
}

/* =========================== rotas básicas =============================== */
app.get('/health', async (_req, res) => {
  let database = false;
  if (pool) {
    try { await pool.query('SELECT 1'); database = true; } catch (_e) {}
  }
  res.status(database ? 200 : 503).json({ ok: database, game: 'Ultima Queda', database });
});

app.post('/api/auth/register', requireDatabase, authRateLimit, async (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');
    const setupKey = String(req.body.ownerSetupKey || '');
    if (!/^[A-Za-z0-9_]{3,18}$/.test(username)) return res.status(400).json({ error: 'Use um nome de3 a18 caracteres: letras, números ou _.' });
    if (Buffer.byteLength(password, 'utf8') < 8 || Buffer.byteLength(password, 'utf8') > 72) return res.status(400).json({ error: 'A senha precisa ter entre8 e72 bytes.' });

    let role = 'player';
    if (username.toLowerCase() === OWNER_USERNAME) {
      const ownerKey = String(process.env.OWNER_SETUP_KEY || '');
      if (!ownerKey) return res.status(503).json({ error: 'A configuração inicial do proprietário ainda não foi ativada.' });
      if (!setupKey || setupKey !== ownerKey) return res.status(403).json({ error: 'Código de configuração do proprietário inválido.' });
      const existingOwner = await pool.query("SELECT id FROM players WHERE role = 'owner' LIMIT 1");
      if (existingOwner.rowCount > 0) return res.status(409).json({ error: 'A conta do proprietário já foi configurada.' });
      role = 'owner';
    }
    const passwordHash = await bcrypt.hash(password, 12);
    const result = await pool.query(
      "INSERT INTO players (username, username_norm, password_hash, role, is_verified) VALUES ($1,$2,$3,$4,$4 = 'owner') RETURNING id, username, role, is_verified, game_data",
      [username, username.toLowerCase(), passwordHash, role]
    );
    const player = result.rows[0];
    return res.status(201).json({ token: issueToken(player), player: { username: player.username, role: player.role, is_verified: !!player.is_verified || player.role === 'owner' }, gameData: player.game_data });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Esse nome de usuário já está em uso ou o proprietário já foi configurado.' });
    console.error('register error:', error.message);
    return res.status(500).json({ error: 'Não foi possível criar a conta agora.' });
  }
});

app.post('/api/owner/claim', requireDatabase, auth, async (req, res) => {
  try {
    if (req.user.role === 'owner') return res.json({ ok: true, role: 'owner' });
    const key = String(process.env.OWNER_SETUP_KEY || '');
    if (!key || String(req.body.ownerSetupKey || '') !== key) return res.status(403).json({ error: 'Código de propriedário inválido.' });
    const r = await pool.query("UPDATE players SET role = 'owner', is_verified = TRUE WHERE id = $1 AND role = 'player' AND NOT EXISTS (SELECT 1 FROM players WHERE role='owner') RETURNING id", [req.user.id]);
    if (!r.rowCount) return res.status(409).json({ error: 'Já existe um proprietário.' });
    return res.json({ ok: true, role: 'owner' });
  } catch (e) {
    console.error('owner claim:', e.message);
    return res.status(500).json({ error: 'Não foi possível definir o proprietário.' });
  }
});

app.post('/api/auth/login', requireDatabase, authRateLimit, async (req, res) => {
  try {
    const username = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const result = await pool.query('SELECT * FROM players WHERE username_norm = $1', [username]);
    const player = result.rows[0];
    if (!player || player.is_banned || !(await bcrypt.compare(password, player.password_hash))) {
      return res.status(401).json({ error: 'Nome de usuário ou senha incorretos.' });
    }
    return res.json({ token: issueToken(player), player: { username: player.username, role: player.role, is_verified: !!player.is_verified || player.role === 'owner' }, gameData: player.game_data });
  } catch (error) {
    console.error('login error:', error.message);
    return res.status(500).json({ error: 'Não foi possível entrar agora.' });
  }
});

app.get('/api/auth/me', requireDatabase, auth, async (req, res) => {
  const result = await pool.query('SELECT username, role, is_verified, game_data FROM players WHERE id = $1', [req.user.id]);
  if (!result.rowCount) return res.status(401).json({ error: 'Conta não encontrada.' });
  const player = result.rows[0];
  res.json({ player: { username: player.username, role: player.role, is_verified: !!player.is_verified || player.role === 'owner' }, gameData: player.game_data });
});

/* ================= sanitização + guarda de progresso ===================== */
function sanitizarGame(d) {
  const n = nInt;
  const lista = (v, cap, mapa) => Array.isArray(v) ? v.slice(0, cap).map(mapa || (x => x)) : [];
  if (!d || typeof d !== 'object' || Array.isArray(d)) return {};
  d.prog = d.prog && typeof d.prog === 'object' ? d.prog : {};
  d.prog.xp = n(d.prog.xp, 0, 1e9, 0);
  d.prog.moedas = n(d.prog.moedas, 0, 1e9, 0);
  d.prog.passe = n(d.prog.passe, 0, 10000, 0);
  d.prog.bau = n(d.prog.bau, 0, 10000, 0);
  d.prog.seq = n(d.prog.seq, 0, 3650, 0);
  for (const key of ['missoes', 'missoesS']) if (d.prog[key] !== undefined) d.prog[key] = lista(d.prog[key], 8);
  d.prog.amigos = lista(d.prog.amigos, 50, x => String(x).slice(0, 18));
  d.prog.mudos = lista(d.prog.mudos, 50, x => String(x).slice(0, 18));
  d.prog.descobridos = lista(d.prog.descobridos, 80, x => String(x).slice(0, 40));
  d.prog.conq = lista(d.prog.conq, 400, x => String(x).slice(0, 40));
  d.prog.temp = d.prog.temp && typeof d.prog.temp === 'object' ? d.prog.temp : { n: 1, fim: Date.now() + 30 * 864e5, insignias: [], msg: '' };
  d.prog.temp.n = n(d.prog.temp.n, 1, 9999, 1);
  d.prog.temp.fim = n(d.prog.temp.fim, 0, 4102444800000, Date.now() + 30 * 864e5);
  d.prog.temp.insignias = lista(d.prog.temp.insignias, 200, x => String(x).slice(0, 24));
  d.rec = d.rec && typeof d.rec === 'object' ? d.rec : {};
  for (const key of ['pontos', 'partidas', 'vitorias', 'abates', 'capas', 'melhor', 'tempo', 'top3', 'melhorPos', 'chat']) {
    d.rec[key] = n(d.rec[key], 0, 1e8, 0);
  }
  if (!d.rec.rank || typeof d.rec.rank !== 'object') d.rec.rank = { on: { rp: 0, rpMax: 0 }, off: { rp: 0, rpMax: 0 } };
  for (const t of ['on', 'off']) {
    const tr = d.rec.rank[t] && typeof d.rec.rank[t] === 'object' ? d.rec.rank[t] : { rp: 0, rpMax: 0 };
    tr.rp = n(tr.rp, 0, 1e6, 0);
    tr.rpMax = Math.max(n(tr.rpMax, 0, 1e6, 0), tr.rp);
    d.rec.rank[t] = tr;
  }
  d.rec.hist = lista(d.rec.hist, 25, h => (h && typeof h === 'object') ? {
    d: n(h.d, 0, 4102444800000, 0), pos: n(h.pos, 1, 999, 1), ab: n(h.ab, 0, 999, 0),
    cap: n(h.cap, 0, 999, 0), rp: n(h.rp, -1000, 1000, 0), v: !!h.v,
    m: h.m === 'on' ? 'on' : 'off', c: !!h.c, x: !!h.x, tempo: n(h.tempo, 0, 36000, 0)
  } : null).filter(Boolean);
  d.cfg = d.cfg && typeof d.cfg === 'object' ? d.cfg : {};
  return d;
}

/* Guarda de progresso: compara com o que está salvo e REPARA valores
   impossíveis (não descarta o resto do save). Devolve a lista de reparos. */
function validarProgresso(velho, novo) {
  const flags = [];
  /* Migração: primeiro save de uma conta nova/confiável (servidor vazio)
     — confia nos dados locais do jogador para não apagar progresso antigo. */
  const vazio = !velho || ((!velho.rec || !Object.keys(velho.rec).length) && (!velho.prog || !Object.keys(velho.prog).length));
  if (vazio) return flags;
  const vr = (velho && velho.rec) || {}, nr = novo.rec || (novo.rec = {});
  const vp = (velho && velho.prog) || {}, np = novo.prog || (novo.prog = {});
  const marca = (campo, de, para) => flags.push({ campo, de, para });

  if (!vr.rank) vr.rank = { on: { rp: 0, rpMax: 0 }, off: { rp: 0, rpMax: 0 } };
  for (const t of ['on', 'off']) {
    const a = vr.rank[t] || { rp: 0, rpMax: 0 };
    const b = (nr.rank && nr.rank[t]) || (nr.rank = nr.rank || {}, nr.rank[t] = { rp: 0, rpMax: 0 });
    if (b.rp - a.rp > 600) { marca(`rank.${t}.rp`, b.rp, a.rp); b.rp = a.rp; }
    if (a.rp - b.rp > 400) { marca(`rank.${t}.rp(perda)`, b.rp, a.rp); b.rp = a.rp; }
    if (b.rpMax < b.rp) b.rpMax = b.rp;
    if (b.rpMax - a.rpMax > 600) { marca(`rank.${t}.rpMax`, b.rpMax, a.rpMax); b.rpMax = Math.max(a.rpMax, b.rp); }
  }
  nr.pontos = Math.max(nr.rank.on.rp, nr.rank.off.rp);

  const dP = (nr.partidas || 0) - (vr.partidas || 0);
  if (dP < 0) { marca('partidas', nr.partidas, vr.partidas); nr.partidas = vr.partidas; }
  else if (dP > 12) { marca('partidas(+)', nr.partidas, vr.partidas + 12); nr.partidas = vr.partidas + 12; }
  nr.vitorias = Math.min(nr.vitorias || 0, nr.partidas || 0);
  nr.top3 = Math.min(nr.top3 || 0, nr.partidas || 0);

  const dP2 = (nr.partidas || 0) - (vr.partidas || 0);
  const dA = (nr.abates || 0) - (vr.abates || 0);
  if (dA < 0) { marca('abates', nr.abates, vr.abates); nr.abates = vr.abates; }
  else if (dA > dP2 * 40 + 60) { marca('abates(+)', nr.abates, vr.abates + dP2 * 40 + 60); nr.abates = vr.abates + dP2 * 40 + 60; }
  const dC = (nr.capas || 0) - (vr.capas || 0);
  if (dC < 0) { marca('capas', nr.capas, vr.capas); nr.capas = vr.capas; }
  else if (dC > dP2 * 20 + 40) { marca('capas(+)', nr.capas, vr.capas + dP2 * 20 + 40); nr.capas = vr.capas + dP2 * 20 + 40; }
  const dT = (nr.tempo || 0) - (vr.tempo || 0);
  if (dT < 0) nr.tempo = vr.tempo;
  else if (dT > dP2 * 3600 + 7200) { marca('tempo', nr.tempo, vr.tempo + dP2 * 3600 + 7200); nr.tempo = vr.tempo + dP2 * 3600 + 7200; }

  /* Histórico: limita crescimento, validade temporal e faixa de RP por linha. */
  const vHist = Array.isArray(vr.hist) ? vr.hist : [];
  const nHist = Array.isArray(nr.hist) ? nr.hist : (nr.hist = []);
  const maxNovos = Math.max(0, dP2) + 3;
  if (nHist.length > vHist.length + maxNovos) { marca('hist(tamanho)', nHist.length, vHist.length + maxNovos); nHist.length = vHist.length + maxNovos; }
  const agora = Date.now();
  for (const h of nHist) {
    if (!h || typeof h !== 'object') continue;
    if (h.rp > 400) { marca('hist.rp', h.rp, 400); h.rp = 400; }
    if (h.rp < -150) { marca('hist.rp(perda)', h.rp, -150); h.rp = -150; }
    if (h.d && (h.d > agora + 600000 || h.d < agora - 10 * 864e5)) { marca('hist.d', h.d, 'fora da janela'); h.d = agora; }
  }

  const dX = (np.xp || 0) - (vp.xp || 0);
  if (dX < 0) { marca('xp', np.xp, vp.xp); np.xp = vp.xp; }
  else if (dX > 3500) { marca('xp(+)', np.xp, vp.xp + 3500); np.xp = vp.xp + 3500; }
  const dM = (np.moedas || 0) - (vp.moedas || 0);
  if (dM > 3000) { marca('moedas(+)', np.moedas, vp.moedas + 3000); np.moedas = vp.moedas + 3000; }

  const vConq = Array.isArray(vp.conq) ? vp.conq.length : 0;
  const nConq = Array.isArray(np.conq) ? np.conq.length : 0;
  if (nConq > vConq + 8) { marca('conq(+)', nConq, vConq + 8); np.conq.length = vConq + 8; }

  return flags;
}

app.put('/api/game/save', requireDatabase, auth, limiter('save', 40, 60000), async (req, res) => {
  try {
    const data = req.body && req.body.gameData;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return res.status(400).json({ error: 'Dados de jogo inválidos.' });
    const safeData = sanitizarGame(JSON.parse(JSON.stringify(data)));
    if (req.user.role === 'owner') {
      safeData.prog = safeData.prog && typeof safeData.prog === 'object' ? safeData.prog : {};
      safeData.prog.moedas = 999999999;
    } else {
      const atual = await pool.query('SELECT game_data FROM players WHERE id = $1', [req.user.id]);
      const velho = (atual.rows[0] && atual.rows[0].game_data) || {};
      const flags = validarProgresso(velho, safeData);
      if (flags.length) {
        await regEvento(req.user.id, 'save_anomaly', { flags });
        console.warn('[anti-cheat] save reparado de', req.user.username, JSON.stringify(flags).slice(0, 300));
      }
    }
    const serialized = JSON.stringify(safeData);
    if (Buffer.byteLength(serialized, 'utf8') > 180000) return res.status(413).json({ error: 'Dados de progresso muito grandes.' });
    await pool.query('UPDATE players SET game_data = $1::jsonb, updated_at = NOW() WHERE id = $2', [serialized, req.user.id]);
    res.json({ ok: true, savedAt: new Date().toISOString() });
  } catch (error) {
    console.error('save error:', error.message);
    res.status(500).json({ error: 'Não foi possível salvar o progresso.' });
  }
});

/* ============================ owner ====================================== */
app.get('/api/owner/players', requireDatabase, auth, ownerOnly, async (_req, res) => {
  try {
    const result = await pool.query(`SELECT id, username, role, is_banned, (is_verified OR role = 'owner') AS is_verified, created_at, updated_at,
      CASE WHEN COALESCE(game_data #>> '{prog,moedas}', '') ~ '^[0-9]+$' THEN (game_data #>> '{prog,moedas}')::BIGINT ELSE 0 END AS coins
      FROM players ORDER BY created_at DESC LIMIT 250`);
    res.json({ players: result.rows });
  } catch (error) {
    console.error('owner list error:', error.message);
    res.status(500).json({ error: 'Não foi possível carregar os jogadores.' });
  }
});

app.patch('/api/owner/players/:id/coins', requireDatabase, auth, ownerOnly, async (req, res) => {
  const amount = Number(req.body.amount);
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > 1000000000) return res.status(400).json({ error: 'Informe um total de moedas válido.' });
  try {
    const result = await pool.query('SELECT id, role, game_data FROM players WHERE id = $1', [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Jogador não encontrado.' });
    if (result.rows[0].role === 'owner') return res.status(400).json({ error: 'O saldo do proprietário é reservado.' });
    const data = result.rows[0].game_data || {};
    data.prog = data.prog && typeof data.prog === 'object' ? data.prog : {};
    data.prog.moedas = amount;
    await pool.query('UPDATE players SET game_data = $1::jsonb, updated_at = NOW() WHERE id = $2', [JSON.stringify(data), req.params.id]);
    res.json({ ok: true, coins: amount });
  } catch (error) {
    console.error('owner coins error:', error.message);
    res.status(500).json({ error: 'Não foi possível atualizar as moedas.' });
  }
});

app.patch('/api/owner/players/:id/verified', requireDatabase, auth, ownerOnly, async (req, res) => {
  const verified = req.body && req.body.verified;
  if (typeof verified !== 'boolean') return res.status(400).json({ error: 'Estado de verificação inválido.' });
  try {
    const result = await pool.query("UPDATE players SET is_verified = $1, updated_at = NOW() WHERE id = $2 AND role <> 'owner' RETURNING id, is_verified", [verified, req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Jogador não encontrado ou conta reservada.' });
    res.json({ ok: true, verified: result.rows[0].is_verified });
  } catch (error) {
    console.error('owner verified error:', error.message);
    res.status(500).json({ error: 'Não foi possível atualizar o selo.' });
  }
});

app.patch('/api/owner/players/:id/ban', requireDatabase, auth, ownerOnly, async (req, res) => {
  const banned = req.body && req.body.banned;
  if (typeof banned !== 'boolean') return res.status(400).json({ error: 'Estado de bloqueio inválido.' });
  try {
    const result = await pool.query("UPDATE players SET is_banned = $1, updated_at = NOW() WHERE id = $2 AND role <> 'owner' RETURNING id", [banned, req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Jogador não encontrado ou não pode ser bloqueado.' });
    res.json({ ok: true, banned });
  } catch (error) {
    console.error('owner ban error:', error.message);
    res.status(500).json({ error: 'Não foi possível atualizar a conta.' });
  }
});

/* Eventos de segurança (API — sem painel visual, conforme a FASE3). */
app.get('/api/owner/security', requireDatabase, auth, ownerOnly, async (_req, res) => {
  try {
    const r = await pool.query(`SELECT s.id, p.username, s.kind, s.detail, s.created_at
      FROM security_events s LEFT JOIN players p ON p.id = s.player_id
      ORDER BY s.id DESC LIMIT 100`);
    res.json({ eventos: r.rows });
  } catch (e) {
    console.error('security list:', e.message);
    res.status(500).json({ error: 'Não foi possível carregar os eventos.' });
  }
});

/* ========================== placar global ================================ */
let lbCache = { t: 0, top: null };
app.get('/api/leaderboard', requireDatabase, async (_req, res) => {
  if (lbCache.top && Date.now() - lbCache.t < 60000) return res.json({ top: lbCache.top });
  try {
    const result = await pool.query("SELECT username, role, is_verified, game_data FROM players WHERE NOT is_banned ORDER BY updated_at DESC LIMIT 1500");
    const top = result.rows.map(p => {
      const g = p.game_data || {};
      const ron = g.rec && g.rec.rank && g.rec.rank.on;
      let rp = ron && Number.isFinite(Number(ron.rp)) ? Math.round(Number(ron.rp)) : NaN;
      if (!Number.isFinite(rp)) rp = Number.isFinite(Number(g.rec && g.rec.pontos)) ? Math.round(Number(g.rec.pontos)) : 0;
      const xp = g.prog && Number.isFinite(Number(g.prog.xp)) ? Math.round(Number(g.prog.xp)) : 0;
      const v = g.rec && Number.isFinite(Number(g.rec.vitorias)) ? Math.round(Number(g.rec.vitorias)) : 0;
      return { nome: String(p.username).slice(0, 18), rp, xp, v, verificado: !!p.is_verified || p.role === 'owner' };
    }).filter(x => x.rp > 0).sort((a, b) => b.rp - a.rp).slice(0, 50);
    lbCache = { t: Date.now(), top };
    res.json({ top });
  } catch (error) {
    console.error('leaderboard error:', error.message);
    res.status(500).json({ error: 'Não foi possível carregar o placar agora.' });
  }
});

/* ============================ amizades =================================== */
const parIds = (x, y) => Number(x) < Number(y) ? [String(x), String(y)] : [String(y), String(x)];

app.get('/api/friends', requireDatabase, auth, async (req, res) => {
  try {
    const eu = req.user.id;
    const aceitos = await pool.query(`SELECT f.a_id, f.b_id, p.username, p.last_seen
      FROM friends f JOIN players p ON p.id = CASE WHEN f.a_id = $1::bigint THEN f.b_id ELSE f.a_id END
      WHERE (f.a_id = $1::bigint OR f.b_id = $1::bigint) AND f.status = 'accepted' AND NOT p.is_banned`, [eu]);
    const pendentes = await pool.query(`SELECT f.id, p.username, f.created_at
      FROM friends f JOIN players p ON p.id = f.requested_by
      WHERE (f.a_id = $1::bigint OR f.b_id = $1::bigint) AND f.status = 'pending' AND f.requested_by <> $1::bigint
      ORDER BY f.id DESC LIMIT 30`, [eu]);
    const agora = Date.now();
    res.json({
      amigos: aceitos.rows.map(r => ({
        nome: r.username,
        online: !!(r.last_seen && agora - new Date(r.last_seen).getTime() < 90000)
      })),
      pedidos: pendentes.rows.map(r => ({ id: String(r.id), nome: r.username }))
    });
  } catch (e) {
    console.error('friends list:', e.message);
    res.status(500).json({ error: 'Não foi possível carregar os amigos.' });
  }
});

app.post('/api/friends', requireDatabase, auth, limiter('friends', 20, 60000), async (req, res) => {
  try {
    const op = String(req.body.op || '');
    const nome = String(req.body.nome || '').trim().toLowerCase();
    if (!nome || !/^[a-z0-9_]{3,18}$/.test(nome)) return res.status(400).json({ error: 'Nome inválido (3 a18 caracteres).' });
    const alvo = await pool.query('SELECT id, username FROM players WHERE username_norm = $1 AND NOT is_banned', [nome]);
    if (!alvo.rowCount) return res.status(404).json({ error: 'Jogador não encontrado.' });
    const outro = alvo.rows[0];
    if (String(outro.id) === req.user.id) return res.status(400).json({ error: 'Você não pode adicionar a si mesmo.' });
    const [a, b] = parIds(req.user.id, outro.id);

    if (op === 'request') {
      const r = await pool.query(`INSERT INTO friends (a_id, b_id, status, requested_by) VALUES ($1,$2,'pending',$3)
        ON CONFLICT (a_id, b_id) DO UPDATE SET status = CASE WHEN friends.status = 'pending' THEN friends.status ELSE 'pending' END,
          requested_by = CASE WHEN friends.status = 'accepted' THEN friends.requested_by ELSE EXCLUDED.requested_by END
        RETURNING id, status`, [a, b, req.user.id]);
      if (r.rows[0].status === 'accepted') return res.status(409).json({ error: 'Vocês já são amigos.' });
      return res.json({ ok: true, status: 'pending', aviso: 'Pedido enviado para ' + outro.username });
    }
    if (op === 'accept') {
      const r = await pool.query(`UPDATE friends SET status = 'accepted'
        WHERE a_id = $1 AND b_id = $2 AND status = 'pending' AND requested_by <> $3::bigint RETURNING id`, [a, b, req.user.id]);
      if (!r.rowCount) return res.status(404).json({ error: 'Pedido não encontrado.' });
      return res.json({ ok: true, status: 'accepted' });
    }
    if (op === 'reject') {
      const r = await pool.query(`DELETE FROM friends WHERE a_id = $1 AND b_id = $2 AND status = 'pending' AND requested_by <> $3::bigint RETURNING id`, [a, b, req.user.id]);
      if (!r.rowCount) return res.status(404).json({ error: 'Pedido não encontrado.' });
      return res.json({ ok: true });
    }
    if (op === 'remove') {
      const r = await pool.query(`DELETE FROM friends WHERE a_id = $1 AND b_id = $2 AND status = 'accepted' RETURNING id`, [a, b]);
      if (!r.rowCount) return res.status(404).json({ error: 'Amizade não encontrada.' });
      return res.json({ ok: true });
    }
    return res.status(400).json({ error: 'Operação inválida.' });
  } catch (e) {
    console.error('friends op:', e.message);
    res.status(500).json({ error: 'Não foi possível concluir a operação.' });
  }
});

/* ============================== squads =================================== */
function gerarCodigoSquad() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = ''; for (let i = 0; i < 6; i++) c += A[Math.floor(Math.random() * A.length)];
  return c;
}

async function meuSquad(eu) {
  const r = await pool.query('SELECT squad_id FROM squad_members WHERE player_id = $1', [eu]);
  if (!r.rowCount) return null;
  const sid = r.rows[0].squad_id;
  const sq = await pool.query('SELECT * FROM squads WHERE id = $1', [sid]);
  if (!sq.rowCount) return null;
  return sq.rows[0];
}

async function montarSquad(squad, eu) {
  const membros = await pool.query(`SELECT p.username, m.ready, p.last_seen, s.leader_id, m.player_id
    FROM squad_members m JOIN players p ON p.id = m.player_id JOIN squads s ON s.id = m.squad_id
    WHERE m.squad_id = $1 ORDER BY m.joined_at`, [squad.id]);
  const convites = await pool.query(`SELECT i.id, p.username AS de, s.code FROM squad_invites i
    JOIN players p ON p.id = i.from_id JOIN squads s ON s.id = i.squad_id
    WHERE i.to_id = $1 ORDER BY i.id DESC LIMIT 20`, [eu]);
  const agora = Date.now();
  let match = null;
  if (squad.state === 'in_match') {
    const m = await pool.query("SELECT id, codigo, mapa, dif, modo FROM matches WHERE squad_id = $1 AND state IN ('open','started') ORDER BY id DESC LIMIT 1", [squad.id]);
    if (m.rowCount) match = { id: String(m.rows[0].id), codigo: m.rows[0].codigo, mapa: m.rows[0].mapa, dif: m.rows[0].dif, modo: m.rows[0].modo };
  }
  return {
    id: String(squad.id),
    code: squad.code,
    state: squad.state,
    lider: String(squad.leader_id),
    souLider: String(squad.leader_id) === String(eu),
    match,
    membros: membros.rows.map(m => ({
      nome: m.username,
      pronto: !!m.ready,
      lider: String(m.player_id) === String(squad.leader_id),
      online: !!(m.last_seen && agora - new Date(m.last_seen).getTime() < 90000)
    })),
    convites: convites.rows.map(c => ({ id: String(c.id), de: c.de, code: c.code }))
  };
}

app.get('/api/squad', requireDatabase, auth, async (req, res) => {
  try {
    const squad = await meuSquad(req.user.id);
    if (!squad) {
      /* Quem ainda não está em squad precisa ver os convites recebidos. */
      const convites = await pool.query(`SELECT i.id, p.username AS de, s.code FROM squad_invites i
        JOIN players p ON p.id = i.from_id JOIN squads s ON s.id = i.squad_id
        WHERE i.to_id = $1 ORDER BY i.id DESC LIMIT 20`, [req.user.id]);
      return res.json({ squad: null, convites: convites.rows.map(c => ({ id: String(c.id), de: c.de, code: c.code })) });
    }
    res.json({ squad: await montarSquad(squad, req.user.id) });
  } catch (e) {
    console.error('squad get:', e.message);
    res.status(500).json({ error: 'Não foi possível carregar o squad.' });
  }
});

app.post('/api/squad', requireDatabase, auth, limiter('squad', 40, 60000), async (req, res) => {
  try {
    const op = String(req.body.op || '');
    const eu = req.user.id;
    const meu = await meuSquad(eu);

    if (op === 'create') {
      if (meu) return res.status(409).json({ error: 'Você já está em um squad.' });
      const code = gerarCodigoSquad();
      const r = await pool.query('INSERT INTO squads (code, leader_id) VALUES ($1,$2) RETURNING *', [code, eu]);
      await pool.query('INSERT INTO squad_members (squad_id, player_id, ready) VALUES ($1,$2,false)', [r.rows[0].id, eu]);
      return res.json({ ok: true, squad: await montarSquad(r.rows[0], eu) });
    }

    if (op === 'invite') {
      if (!meu) return res.status(400).json({ error: 'Crie um squad primeiro.' });
      if (String(meu.leader_id) !== String(eu)) return res.status(403).json({ error: 'Só o líder convida.' });
      if (meu.state !== 'lobby') return res.status(409).json({ error: 'O squad já está em partida.' });
      const conta = await pool.query('SELECT COUNT(*)::int AS n FROM squad_members WHERE squad_id = $1', [meu.id]);
      if (conta.rows[0].n >= 4) return res.status(409).json({ error: 'Squad cheio (máx.4).' });
      const nome = String(req.body.nome || '').trim().toLowerCase();
      const alvo = await pool.query('SELECT id, username FROM players WHERE username_norm = $1 AND NOT is_banned', [nome]);
      if (!alvo.rowCount) return res.status(404).json({ error: 'Jogador não encontrado.' });
      if (String(alvo.rows[0].id) === eu) return res.status(400).json({ error: 'Você não pode convidar a si mesmo.' });
      const [a, b] = parIds(eu, alvo.rows[0].id);
      const amizade = await pool.query("SELECT 1 FROM friends WHERE a_id=$1 AND b_id=$2 AND status='accepted'", [a, b]);
      if (!amizade.rowCount) return res.status(400).json({ error: 'Convide apenas amigos aceitos (adicione-o antes).' });
      const ja = await pool.query('SELECT 1 FROM squad_members WHERE player_id = $1', [alvo.rows[0].id]);
      if (ja.rowCount) return res.status(409).json({ error: 'Esse jogador já está em um squad.' });
      await pool.query(`INSERT INTO squad_invites (squad_id, to_id, from_id) VALUES ($1,$2,$3)
        ON CONFLICT (squad_id, to_id) DO NOTHING`, [meu.id, alvo.rows[0].id, eu]);
      return res.json({ ok: true, aviso: 'Convite enviado para ' + alvo.rows[0].username });
    }

    if (op === 'respond') {
      const aceito = !!req.body.accept;
      const inviteId = nInt(req.body.inviteId, 1, 1e12, 0);
      const conv = await pool.query('SELECT * FROM squad_invites WHERE id = $1 AND to_id = $2', [inviteId, eu]);
      if (!conv.rowCount) return res.status(404).json({ error: 'Convite não encontrado ou expirado.' });
      const sid = conv.rows[0].squad_id;
      await pool.query('DELETE FROM squad_invites WHERE to_id = $1', [eu]);   // respondeu: limpa os outros
      if (!aceito) {
        await pool.query('DELETE FROM squad_invites WHERE id = $1', [inviteId]);
        return res.json({ ok: true, recusado: true });
      }
      if (meu) return res.status(409).json({ error: 'Você já está em um squad.' });
      const sq = await pool.query('SELECT * FROM squads WHERE id = $1', [sid]);
      if (!sq.rowCount || sq.rows[0].state !== 'lobby') return res.status(409).json({ error: 'Esse squad não está disponível.' });
      const conta = await pool.query('SELECT COUNT(*)::int AS n FROM squad_members WHERE squad_id = $1', [sid]);
      if (conta.rows[0].n >= 4) return res.status(409).json({ error: 'Squad cheio.' });
      await pool.query('INSERT INTO squad_members (squad_id, player_id, ready) VALUES ($1,$2,false)', [sid, eu]);
      return res.json({ ok: true, squad: await montarSquad(sq.rows[0], eu) });
    }

    if (!meu) return res.status(400).json({ error: 'Você não está em um squad.' });

    if (op === 'ready') {
      await pool.query('UPDATE squad_members SET ready = $1 WHERE squad_id = $2 AND player_id = $3', [!!req.body.ready, meu.id, eu]);
      return res.json({ ok: true, squad: await montarSquad(meu, eu) });
    }

    if (op === 'leave') {
      const eraLider = String(meu.leader_id) === String(eu);
      await pool.query('DELETE FROM squad_members WHERE squad_id = $1 AND player_id = $2', [meu.id, eu]);
      await pool.query('DELETE FROM squad_invites WHERE squad_id = $1 AND (from_id = $2 OR to_id = $2)', [meu.id, eu]);
      const resto = await pool.query('SELECT player_id FROM squad_members WHERE squad_id = $1 ORDER BY joined_at LIMIT 1', [meu.id]);
      if (!resto.rowCount) {
        await pool.query('DELETE FROM squads WHERE id = $1', [meu.id]);
      } else if (eraLider) {
        await pool.query('UPDATE squads SET leader_id = $1 WHERE id = $2', [resto.rows[0].player_id, meu.id]);
        await pool.query('DELETE FROM squad_invites WHERE squad_id = $1 AND from_id = $2', [meu.id, eu]);
      }
      return res.json({ ok: true, saiu: true });
    }

    if (op === 'transfer') {
      if (String(meu.leader_id) !== String(eu)) return res.status(403).json({ error: 'Só o líder transfere a liderança.' });
      const nome = String(req.body.nome || '').trim().toLowerCase();
      const m = await pool.query('SELECT p.id FROM squad_members m JOIN players p ON p.id = m.player_id WHERE m.squad_id = $1 AND p.username_norm = $2', [meu.id, nome]);
      if (!m.rowCount) return res.status(404).json({ error: 'Jogador não está no squad.' });
      await pool.query('UPDATE squads SET leader_id = $1 WHERE id = $2', [m.rows[0].id, meu.id]);
      return res.json({ ok: true, squad: await montarSquad({ ...meu, leader_id: m.rows[0].id }, eu) });
    }

    if (op === 'start') {
      if (String(meu.leader_id) !== String(eu)) return res.status(403).json({ error: 'Só o líder inicia a partida.' });
      if (meu.state !== 'lobby') return res.status(409).json({ error: 'O squad já está em partida.' });
      const membros = await pool.query('SELECT player_id, ready FROM squad_members WHERE squad_id = $1', [meu.id]);
      if (!membros.rowCount) return res.status(400).json({ error: 'Squad vazio.' });
      if (membros.rows.some(m => !m.ready)) return res.status(409).json({ error: 'Todos precisam estar prontos.' });
      /* Proteção: ninguém pode estar em outra partida started. */
      const emOutra = await pool.query(`SELECT p.username FROM players p JOIN matches m ON m.id = p.current_match_id
        WHERE p.id = ANY($1::bigint[]) AND m.state = 'started'`, [membros.rows.map(m => m.player_id)]);
      if (emOutra.rowCount) return res.status(409).json({ error: 'Alguém do squad já está em outra partida: ' + emOutra.rows[0].username });

      const codigo = String(req.body.codigo || '').trim().toUpperCase();
      if (!/^[A-Z0-9]{4,8}$/.test(codigo)) return res.status(400).json({ error: 'Código de sala inválido.' });
      const modo = ['br', 'treino', 'custom', 'explorar'].includes(String(req.body.modo)) ? String(req.body.modo) : 'br';
      const mapa = ['vale', 'cidade', 'floresta', 'industrial'].includes(String(req.body.mapa)) ? String(req.body.mapa) : 'vale';
      const dif = ['facil', 'normal', 'dificil'].includes(String(req.body.dif)) ? String(req.body.dif) : 'normal';
      const ranquear = req.body.ranquear !== false && modo !== 'treino' && modo !== 'explorar';

      const match = await pool.query(`INSERT INTO matches (codigo, host_id, squad_id, modo, mapa, dif, ranquear, max_players, state)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'open') RETURNING id`, [codigo, eu, meu.id, modo, mapa, dif, ranquear, nInt(req.body.max, 2, 30, 16)]);
      for (const m of membros.rows) {
        await pool.query(`INSERT INTO match_players (match_id, player_id, is_host) VALUES ($1,$2,$3)
          ON CONFLICT DO NOTHING`, [match.rows[0].id, m.player_id, String(m.player_id) === String(eu)]);
      }
      await pool.query(`UPDATE players SET current_match_id = $1 WHERE id = ANY($2::bigint[]) AND (current_match_id IS NULL OR current_match_id = $1)`,
        [match.rows[0].id, membros.rows.map(m => m.player_id)]);
      await pool.query("UPDATE squads SET state = 'in_match' WHERE id = $1", [meu.id]);
      await regEvento(eu, 'match_create', { match: String(match.rows[0].id), squad: String(meu.id), codigo });
      return res.json({ ok: true, match: { id: String(match.rows[0].id), codigo }, squad: await montarSquad({ ...meu, state: 'in_match' }, eu) });
    }

    if (op === 'matchfail') {
      const matchId = nInt(req.body.matchId, 1, 1e12, 0);
      const m = await pool.query("SELECT * FROM matches WHERE id = $1 AND squad_id = $2 AND state = 'open'", [matchId, meu.id]);
      if (!m.rowCount) return res.status(404).json({ error: 'Partida não encontrada ou já iniciada.' });
      if (String(m.rows[0].host_id) !== String(eu)) return res.status(403).json({ error: 'Só o líder pode cancelar a busca.' });
      await pool.query('DELETE FROM matches WHERE id = $1', [matchId]);       // match_players em cascata
      await pool.query('UPDATE players SET current_match_id = NULL WHERE current_match_id = $1', [matchId]);
      await pool.query("UPDATE squads SET state = 'lobby' WHERE id = $1", [meu.id]);
      await pool.query('UPDATE squad_members SET ready = false WHERE squad_id = $1', [meu.id]);
      await regEvento(eu, 'match_fail', { match: String(matchId) });
      return res.json({ ok: true, squad: await montarSquad({ ...meu, state: 'lobby' }, eu) });
    }

    return res.status(400).json({ error: 'Operação inválida.' });
  } catch (e) {
    console.error('squad op:', e.message);
    res.status(500).json({ error: 'Não foi possível concluir a operação.' });
  }
});

/* ============================= partidas ================================== */
async function matchPorCodigo(codigo) {
  const r = await pool.query("SELECT * FROM matches WHERE codigo = $1 AND state IN ('open','started') ORDER BY id DESC LIMIT 1", [codigo]);
  return r.rowCount ? r.rows[0] : null;
}

/* Criação de partida para salas SEM squad (host registra a sala). */
app.post('/api/matches', requireDatabase, auth, limiter('match', 30, 60000), async (req, res) => {
  try {
    const codigo = String(req.body.codigo || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4,8}$/.test(codigo)) return res.status(400).json({ error: 'Código de sala inválido.' });
    const existente = await matchPorCodigo(codigo);
    if (existente) return res.json({ ok: true, match: { id: String(existente.id), codigo: existente.codigo }, existente: true });
    const meu = await meuSquad(req.user.id);
    if (meu && meu.state === 'in_match') {
      const m = await pool.query("SELECT id, codigo FROM matches WHERE squad_id = $1 AND state IN ('open','started') ORDER BY id DESC LIMIT 1", [meu.id]);
      if (m.rowCount) return res.json({ ok: true, match: { id: String(m.rows[0].id), codigo: m.rows[0].codigo }, existente: true });
    }
    const modo = ['br', 'treino', 'custom', 'explorar'].includes(String(req.body.modo)) ? String(req.body.modo) : 'br';
    const mapa = ['vale', 'cidade', 'floresta', 'industrial'].includes(String(req.body.mapa)) ? String(req.body.mapa) : 'vale';
    const dif = ['facil', 'normal', 'dificil'].includes(String(req.body.dif)) ? String(req.body.dif) : 'normal';
    const ranquear = req.body.ranquear !== false && modo !== 'treino' && modo !== 'explorar';
    const r = await pool.query(`INSERT INTO matches (codigo, host_id, squad_id, modo, mapa, dif, ranquear, max_players)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [codigo, req.user.id, meu ? meu.id : null, modo, mapa, dif, ranquear, nInt(req.body.max, 2, 30, 16)]);
    await pool.query('INSERT INTO match_players (match_id, player_id, is_host) VALUES ($1,$2,true) ON CONFLICT DO NOTHING', [r.rows[0].id, req.user.id]);
    await pool.query('UPDATE players SET current_match_id = $1 WHERE id = $2', [r.rows[0].id, req.user.id]);
    res.json({ ok: true, match: { id: String(r.rows[0].id), codigo } });
  } catch (e) {
    console.error('match create:', e.message);
    res.status(500).json({ error: 'Não foi possível registrar a partida.' });
  }
});

/* Entrada de um jogador na partida da sala. */
app.post('/api/matches/join', requireDatabase, auth, limiter('match', 60, 60000), async (req, res) => {
  try {
    const codigo = String(req.body.codigo || '').trim().toUpperCase();
    const match = await matchPorCodigo(codigo);
    if (!match) return res.status(404).json({ error: 'Partida não encontrada ou encerrada.' });
    if (match.state === 'closed') return res.status(409).json({ error: 'Partida já encerrada.' });
    /* Proteção contra duas partidas simultâneas. */
    if (req.user.current_match_id) {
      const outra = await pool.query("SELECT id, state FROM matches WHERE id = $1", [req.user.current_match_id]);
      if (outra.rowCount && outra.rows[0].state === 'started' && String(outra.rows[0].id) !== String(match.id)) {
        await regEvento(req.user.id, 'dup_match', { atual: String(outra.rows[0].id), tentou: codigo });
        return res.status(409).json({ error: 'Você já está em outra partida em andamento.' });
      }
    }
    const conta = await pool.query('SELECT COUNT(*)::int AS n FROM match_players WHERE match_id = $1', [match.id]);
    if (conta.rows[0].n >= match.max_players) return res.status(409).json({ error: 'Partida cheia.' });
    await pool.query('INSERT INTO match_players (match_id, player_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [match.id, req.user.id]);
    await pool.query('UPDATE players SET current_match_id = $1 WHERE id = $2 AND (current_match_id IS NULL OR current_match_id = $1)', [match.id, req.user.id]);
    res.json({ ok: true, match: { id: String(match.id), codigo: match.codigo, mapa: match.mapa } });
  } catch (e) {
    console.error('match join:', e.message);
    res.status(500).json({ error: 'Não foi possível entrar na partida.' });
  }
});

/* Host dá o início (valida que é o host). */
app.post('/api/matches/:id/start', requireDatabase, auth, async (req, res) => {
  try {
    const id = nInt(req.params.id, 1, 1e12, 0);
    const m = await pool.query('SELECT * FROM matches WHERE id = $1', [id]);
    if (!m.rowCount) return res.status(404).json({ error: 'Partida não encontrada.' });
    if (String(m.rows[0].host_id) !== req.user.id) return res.status(403).json({ error: 'Só o host pode iniciar.' });
    if (m.rows[0].state === 'started') return res.json({ ok: true, jaIniciada: true });
    if (m.rows[0].state !== 'open') return res.status(409).json({ error: 'Partida indisponível.' });
    await pool.query("UPDATE matches SET state = 'started', started_at = NOW() WHERE id = $1", [id]);
    res.json({ ok: true });
  } catch (e) {
    console.error('match start:', e.message);
    res.status(500).json({ error: 'Não foi possível iniciar.' });
  }
});

/* Resultado validado: o servidor calcula recompensas e grava o histórico. */
app.post('/api/matches/:id/result', requireDatabase, auth, limiter('result', 12, 60000), async (req, res) => {
  try {
    const id = nInt(req.params.id, 1, 1e12, 0);
    const m = await pool.query('SELECT * FROM matches WHERE id = $1', [id]);
    if (!m.rowCount) return res.status(404).json({ error: 'Partida não encontrada.' });
    const match = m.rows[0];
    if (match.state !== 'started') return res.status(409).json({ error: 'Partida ainda não iniciada (ou já encerrada).' });
    const mp = await pool.query('SELECT * FROM match_players WHERE match_id = $1 AND player_id = $2', [id, req.user.id]);
    if (!mp.rowCount) return res.status(403).json({ error: 'Você não participou desta partida.' });
    if (mp.rows[0].result) {
      await regEvento(req.user.id, 'result_duplicado', { match: String(id) });
      return res.status(409).json({ error: 'Resultado já registrado para esta partida.' });
    }

    /* Validação dos dados informados. */
    const numInteiro = v => Number.isInteger(Number(v));
    const pos = Number(req.body.pos), ab = Number(req.body.ab), cap = Number(req.body.cap), tempo = Number(req.body.tempo);
    const venceu = req.body.v === true;
    const suspeitos = [];
    if (!numInteiro(pos) || pos < 1 || pos > match.max_players) suspeitos.push('pos');
    if (!numInteiro(ab) || ab < 0 || ab > match.max_players) suspeitos.push('ab');
    if (!numInteiro(cap) || cap < 0 || cap > match.max_players) suspeitos.push('cap');
    if (!numInteiro(tempo) || tempo < 0 || tempo > 3600) suspeitos.push('tempo');
    if (pos === 1 && !venceu) suspeitos.push('v');
    if (suspeitos.length) {
      await regEvento(req.user.id, 'result_invalido', { match: String(id), suspeitos, body: req.body });
      return res.status(400).json({ error: 'Dados de resultado inválidos (' + suspeitos.join(',') + ').' });
    }

    /* Recompensas autoritativas. */
    const g = await pool.query('SELECT game_data FROM players WHERE id = $1', [req.user.id]);
    const dados = sanitizarGame(JSON.parse(JSON.stringify((g.rows[0] && g.rows[0].game_data) || {})));
    const rec = dados.rec, prog = dados.prog;
    const rp0 = rec.rank.on.rp | 0;
    const pts = calcularPontosServidor(rp0, pos, ab, cap, match.max_players, match.dif, match.ranquear);
    const xp2Pendente = prog.xp2 !== diaNum();
    const xp = calcularXpServidor(pos, ab, cap, venceu, xp2Pendente);
    const moedas = calcularMoedasServidor(ab, venceu);

    rec.partidas = (rec.partidas | 0) + 1;
    if (venceu) rec.vitorias = (rec.vitorias | 0) + 1;
    rec.abates = (rec.abates | 0) + ab;
    rec.capas = (rec.capas | 0) + cap;
    if (ab > (rec.melhor | 0)) rec.melhor = ab;
    if (pos <= 3) rec.top3 = (rec.top3 | 0) + 1;
    rec.tempo = (rec.tempo | 0) + Math.round(tempo);
    if (!rec.melhorPos || pos < rec.melhorPos) rec.melhorPos = pos;

    if (match.ranquear) {
      const trk = rec.rank.on;
      trk.rp = Math.max(0, (trk.rp | 0) + pts);
      trk.rpMax = Math.max(trk.rpMax | 0, trk.rp);
      rec.hist.unshift({ d: Date.now(), pos, ab, cap, rp: pts, v: venceu, m: 'on', c: match.modo === 'custom', x: false, tempo: Math.round(tempo) });
      if (rec.hist.length > 25) rec.hist.length = 25;
    }
    rec.pontos = Math.max(rec.rank.on.rp, rec.rank.off.rp);

    prog.xp = (prog.xp | 0) + xp;
    if (xp2Pendente) prog.xp2 = diaNum();
    prog.moedas = (prog.moedas | 0) + moedas;

    await pool.query(`UPDATE match_players SET result = $1::jsonb, rp_awarded = $2, xp_awarded = $3, coins_awarded = $4
      WHERE match_id = $5 AND player_id = $6 AND result IS NULL`,
      [JSON.stringify({ pos, ab, cap, tempo, v: venceu, rp: pts, xp, moedas }), pts, xp, moedas, id, req.user.id]);
    await pool.query('UPDATE players SET game_data = $1::jsonb, current_match_id = NULL, updated_at = NOW() WHERE id = $2',
      [JSON.stringify(dados), req.user.id]);

    /* Fecha a partida quando todos responderam. */
    const pend = await pool.query('SELECT COUNT(*)::int AS n FROM match_players WHERE match_id = $1 AND result IS NULL', [id]);
    if (!pend.rows[0].n) await pool.query("UPDATE matches SET state = 'closed', closed_at = NOW() WHERE id = $1", [id]);

    await regEvento(req.user.id, 'result_ok', { match: String(id), pos, ab, cap, rp: pts, xp, moedas });
    res.json({ ok: true, gameData: dados, recompensas: { rp: pts, xp, moedas } });
  } catch (e) {
    console.error('match result:', e.message);
    res.status(500).json({ error: 'Não foi possível registrar o resultado.' });
  }
});

/* Sair da partida (desconexão sem corromper nada). */
app.post('/api/matches/leave', requireDatabase, auth, async (req, res) => {
  try {
    await pool.query('UPDATE players SET current_match_id = NULL WHERE id = $1', [req.user.id]);
    res.json({ ok: true });
  } catch (e) {
    res.json({ ok: true });   // melhor esforço
  }
});

/* ============================== chat ===================================== */
function limparTexto(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, '')                 // remove qualquer marcação HTML
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

/* Resolve o canal e garante que o usuário tem acesso. Devolve {ch, erro}. */
async function resolverCanal(eu, usuario, chBruto) {
  const ch = String(chBruto || '');
  if (ch.startsWith('dm:')) {
    const outro = ch.slice(3).trim().toLowerCase();
    if (!/^[a-z0-9_]{3,18}$/.test(outro)) return { erro: 'Canal inválido.' };
    const alvo = await pool.query('SELECT id FROM players WHERE username_norm = $1 AND NOT is_banned', [outro]);
    if (!alvo.rowCount) return { erro: 'Jogador não encontrado.' };
    const [a, b] = parIds(usuario.id, alvo.rows[0].id);
    const amizade = await pool.query("SELECT 1 FROM friends WHERE a_id=$1 AND b_id=$2 AND status='accepted'", [a, b]);
    if (!amizade.rowCount) return { erro: 'Converse apenas com amigos aceitos.' };
    return { ch: 'dm:' + Math.min(Number(usuario.id), Number(alvo.rows[0].id)) + ':' + Math.max(Number(usuario.id), Number(alvo.rows[0].id)) };
  }
  if (ch === 'squad') {
    const squad = await meuSquad(usuario.id);
    if (!squad) return { erro: 'Você não está em um squad.' };
    return { ch: 'sq:' + squad.id };
  }
  if (ch.startsWith('match:')) {
    const codigo = ch.slice(6).trim().toUpperCase();
    const match = await matchPorCodigo(codigo);
    if (!match) return { erro: 'Partida não encontrada.' };
    const p = await pool.query('SELECT 1 FROM match_players WHERE match_id = $1 AND player_id = $2', [match.id, usuario.id]);
    if (!p.rowCount) return { erro: 'Você não participa desta partida.' };
    return { ch: 'mt:' + match.id };
  }
  return { erro: 'Canal desconhecido.' };
}

app.get('/api/chat', requireDatabase, auth, async (req, res) => {
  try {
    const r = await resolverCanal(req.user, req.user, req.query.ch);
    if (r.erro) return res.status(400).json({ error: r.erro });
    const before = req.query.before ? nInt(req.query.before, 1, 1e12, 0) : 0;
    const limit = nInt(req.query.limit, 1, 50, 30);
    const msgs = await pool.query(`SELECT id, sender_name, body, created_at FROM messages
      WHERE ch = $1 AND ($2 = 0 OR id < $2) ORDER BY id DESC LIMIT $3`, [r.ch, before, limit]);
    res.json({ mensagens: msgs.rows.reverse().map(m => ({
      id: String(m.id), de: m.sender_name, txt: m.body, em: new Date(m.created_at).toISOString()
    })) });
  } catch (e) {
    console.error('chat get:', e.message);
    res.status(500).json({ error: 'Não foi possível carregar as mensagens.' });
  }
});

app.post('/api/chat', requireDatabase, auth, limiter('chat', 6, 10000), async (req, res) => {
  try {
    const corpo = limparTexto(req.body.corpo);
    if (!corpo) return res.status(400).json({ error: 'Mensagem vazia ou inválida.' });
    if (corpo.length > 240) return res.status(400).json({ error: 'Mensagem muito longa (máx.240).' });
    const r = await resolverCanal(req.user, req.user, req.body.ch);
    if (r.erro) return res.status(400).json({ error: r.erro });
    const inserida = await pool.query('INSERT INTO messages (ch, sender_id, sender_name, body) VALUES ($1,$2,$3,$4) RETURNING id, created_at',
      [r.ch, req.user.id, req.user.username.slice(0, 18), corpo]);
    res.json({ ok: true, mensagem: { id: String(inserida.rows[0].id), de: req.user.username, txt: corpo, em: new Date(inserida.rows[0].created_at).toISOString() } });
  } catch (e) {
    console.error('chat post:', e.message);
    res.status(500).json({ error: 'Não foi possível enviar a mensagem.' });
  }
});

/* =========================== estáticos =================================== */
app.use(express.static(__dirname, { extensions: ['html'] }));
app.get('*', (_req, res) => res.sendFile(__dirname + '/index.html'));

/* =========================== boot ======================================== */
async function iniciar() {
  await initDatabase();
  return new Promise(resolve => server.listen(PORT, '0.0.0.0', () => {
    console.log(`Última Queda FASE3 na porta ${PORT}`);
    resolve();
  }));
}

if (require.main === module) {
  iniciar().catch(error => {
    console.error('Falha ao preparar banco de dados:', error);
    process.exit(1);
  });
}

module.exports = { app, server, pool, iniciar, sanitizarGame, validarProgresso, calcularPontosServidor, calcularXpServidor, calcularMoedasServidor, diaNum };
