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
const pool = process.env.DATABASE_URL ? new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined,
  max: 5,
  idleTimeoutMillis: 30000
}) : null;

app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));
app.use('/peerjs', ExpressPeerServer(server, { proxied: true, debug: false }));

const requireDatabase = (_req, res, next) => {
  if (!pool) return res.status(503).json({ error: 'Banco de dados ainda não configurado no Render.' });
  if (!JWT_SECRET) return res.status(503).json({ error: 'JWT_SECRET ainda não configurado no Render.' });
  next();
};

async function initDatabase() {
  if (!pool) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS players (
    id BIGSERIAL PRIMARY KEY,
    username VARCHAR(18) NOT NULL,
    username_norm VARCHAR(18) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role VARCHAR(12) NOT NULL DEFAULT 'player' CHECK (role IN ('player','owner')),
    game_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
}

function issueToken(player) {
  return jwt.sign({ sub: String(player.id), username: player.username, role: player.role }, JWT_SECRET, { expiresIn: '7d' });
}
function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  try {
    if (!token) throw new Error('missing');
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (_e) {
    res.status(401).json({ error: 'Sessão inválida ou expirada. Entre novamente.' });
  }
}

// Limite simples por IP para dificultar tentativas automatizadas de senha.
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

app.get('/health', (_req, res) => res.status(200).json({ ok: true, game: 'Ultima Queda', database: Boolean(pool) }));

app.post('/api/auth/register', requireDatabase, authRateLimit, async (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');
    const setupKey = String(req.body.ownerSetupKey || '');
    if (!/^[A-Za-z0-9_]{3,18}$/.test(username)) return res.status(400).json({ error: 'Use um nome de 3 a 18 caracteres: letras, números ou _.' });
    if (Buffer.byteLength(password, 'utf8') < 8 || Buffer.byteLength(password, 'utf8') > 72) return res.status(400).json({ error: 'A senha precisa ter entre 8 e 72 bytes.' });

    let role = 'player';
    const ownerUsername = String(process.env.OWNER_USERNAME || '').trim().toLowerCase();
    const ownerKey = String(process.env.OWNER_SETUP_KEY || '');
    if (ownerUsername && username.toLowerCase() === ownerUsername && ownerKey && setupKey && setupKey === ownerKey) {
      const existingOwner = await pool.query("SELECT id FROM players WHERE role = 'owner' LIMIT 1");
      if (existingOwner.rowCount === 0) role = 'owner';
    }
    const passwordHash = await bcrypt.hash(password, 12);
    const result = await pool.query(
      'INSERT INTO players (username, username_norm, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id, username, role, game_data',
      [username, username.toLowerCase(), passwordHash, role]
    );
    const player = result.rows[0];
    return res.status(201).json({ token: issueToken(player), player: { username: player.username, role: player.role }, gameData: player.game_data });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Esse nome de usuário já está em uso.' });
    console.error('register error:', error.message);
    return res.status(500).json({ error: 'Não foi possível criar a conta agora.' });
  }
});

app.post('/api/auth/login', requireDatabase, authRateLimit, async (req, res) => {
  try {
    const username = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const result = await pool.query('SELECT id, username, password_hash, role, game_data FROM players WHERE username_norm = $1', [username]);
    const player = result.rows[0];
    if (!player || !(await bcrypt.compare(password, player.password_hash))) return res.status(401).json({ error: 'Nome de usuário ou senha incorretos.' });
    return res.json({ token: issueToken(player), player: { username: player.username, role: player.role }, gameData: player.game_data });
  } catch (error) {
    console.error('login error:', error.message);
    return res.status(500).json({ error: 'Não foi possível entrar agora.' });
  }
});

app.get('/api/auth/me', requireDatabase, auth, async (req, res) => {
  const result = await pool.query('SELECT username, role, game_data FROM players WHERE id = $1', [req.user.sub]);
  if (!result.rowCount) return res.status(401).json({ error: 'Conta não encontrada.' });
  const player = result.rows[0];
  res.json({ player: { username: player.username, role: player.role }, gameData: player.game_data });
});

app.put('/api/game/save', requireDatabase, auth, async (req, res) => {
  try {
    const data = req.body && req.body.gameData;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return res.status(400).json({ error: 'Dados de jogo inválidos.' });
    const serialized = JSON.stringify(data);
    if (Buffer.byteLength(serialized, 'utf8') > 180000) return res.status(413).json({ error: 'Dados de progresso muito grandes.' });
    await pool.query('UPDATE players SET game_data = $1::jsonb, updated_at = NOW() WHERE id = $2', [serialized, req.user.sub]);
    res.json({ ok: true, savedAt: new Date().toISOString() });
  } catch (error) {
    console.error('save error:', error.message);
    res.status(500).json({ error: 'Não foi possível salvar o progresso.' });
  }
});

app.use(express.static(__dirname, { extensions: ['html'] }));
app.get('*', (_req, res) => res.sendFile(__dirname + '/index.html'));

initDatabase().then(() => {
  server.listen(PORT, '0.0.0.0', () => console.log(`Última Queda online na porta ${PORT}`));
}).catch(error => {
  console.error('Falha ao preparar banco de dados:', error);
  process.exit(1);
});
