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
    is_banned BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query('ALTER TABLE players ADD COLUMN IF NOT EXISTS is_banned BOOLEAN NOT NULL DEFAULT FALSE');
  await pool.query('ALTER TABLE players ADD COLUMN IF NOT EXISTS ban_until TIMESTAMPTZ');
  await pool.query('ALTER TABLE players ADD COLUMN IF NOT EXISTS ban_reason TEXT');
  await pool.query('ALTER TABLE players ADD COLUMN IF NOT EXISTS banned_by BIGINT REFERENCES players(id) ON DELETE SET NULL');
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS players_single_owner ON players (role) WHERE role = 'owner'");
  await pool.query(`CREATE TABLE IF NOT EXISTS ban_history (
    id BIGSERIAL PRIMARY KEY,
    player_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
    player_username VARCHAR(18) NOT NULL,
    action VARCHAR(12) NOT NULL CHECK (action IN ('ban','unban')),
    reason VARCHAR(240) NOT NULL,
    expires_at TIMESTAMPTZ,
    admin_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
    admin_username VARCHAR(18) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS ban_history_created_at_idx ON ban_history (created_at DESC)');

}

function issueToken(player) {
  return jwt.sign({ sub: String(player.id) }, JWT_SECRET, { expiresIn: '7d' });
}

async function auth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return res.status(401).json({ error: 'Entre na sua conta para continuar.' });
    const decoded = jwt.verify(token, JWT_SECRET);
    const result = await pool.query(`SELECT id, username, role, is_banned, ban_until,
      (is_banned AND (ban_until IS NULL OR ban_until > NOW())) AS ban_active
      FROM players WHERE id = $1`, [decoded.sub]);
    const player = result.rows[0];
    if (!player) return res.status(401).json({ error: 'Sessão inválida ou conta indisponível.' });
    if (player.ban_active) return res.status(403).json({ error: player.ban_until ? 'Sua conta está banida até ' + new Date(player.ban_until).toLocaleString('pt-BR') + '.' : 'Sua conta foi banida permanentemente.' });
    if (player.is_banned) await pool.query('UPDATE players SET is_banned = FALSE, ban_until = NULL, ban_reason = NULL, banned_by = NULL WHERE id = $1', [player.id]);
    req.user = { id: String(player.id), username: player.username, role: player.role };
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
    if (!/^[A-Za-z0-9_]{3,18}$/.test(username)) return res.status(400).json({ error: 'Use um nome de 3 a 18 caracteres: letras, números ou _.' });
    if (Buffer.byteLength(password, 'utf8') < 8 || Buffer.byteLength(password, 'utf8') > 72) return res.status(400).json({ error: 'A senha precisa ter entre 8 e 72 bytes.' });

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
      'INSERT INTO players (username, username_norm, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id, username, role, game_data',
      [username, username.toLowerCase(), passwordHash, role]
    );
    const player = result.rows[0];
    return res.status(201).json({ token: issueToken(player), player: { username: player.username, role: player.role }, gameData: player.game_data });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Esse nome de usuário já está em uso ou o proprietário já foi configurado.' });
    console.error('register error:', error.message);
    return res.status(500).json({ error: 'Não foi possível criar a conta agora.' });
  }
});

app.post('/api/auth/login', requireDatabase, authRateLimit, async (req, res) => {
  try {
    const username = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const result = await pool.query(`SELECT id, username, password_hash, role, game_data, is_banned, ban_until,
      (is_banned AND (ban_until IS NULL OR ban_until > NOW())) AS ban_active
      FROM players WHERE username_norm = $1`, [username]);
    const player = result.rows[0];
    if (!player || !(await bcrypt.compare(password, player.password_hash))) return res.status(401).json({ error: 'Nome de usuário ou senha incorretos.' });
    if (player.ban_active) return res.status(403).json({ error: player.ban_until ? 'Conta banida até ' + new Date(player.ban_until).toLocaleString('pt-BR') + '.' : 'Esta conta foi banida permanentemente.' });
    if (player.is_banned) await pool.query('UPDATE players SET is_banned = FALSE, ban_until = NULL, ban_reason = NULL, banned_by = NULL WHERE id = $1', [player.id]);

    // Permite reivindicar a conta existente do proprietário sem criar outra conta.
    // A senha da conta e a chave privada do Render são exigidas; a promoção é feita no banco.
    const setupKey = String(req.body.ownerSetupKey || '');
    if (setupKey && player.role !== 'owner' && username === OWNER_USERNAME) {
      const ownerKey = String(process.env.OWNER_SETUP_KEY || '');
      if (!ownerKey) return res.status(503).json({ error: 'A configuração inicial do proprietário ainda não foi ativada.' });
      if (setupKey !== ownerKey) return res.status(403).json({ error: 'Código de configuração do proprietário inválido.' });
      const existingOwner = await pool.query("SELECT id FROM players WHERE role = 'owner' LIMIT 1");
      if (existingOwner.rowCount > 0) return res.status(409).json({ error: 'A conta do proprietário já foi configurada.' });
      const promoted = await pool.query("UPDATE players SET role = 'owner', updated_at = NOW() WHERE id = $1 AND role = 'player' RETURNING id, username, role, game_data", [player.id]);
      if (!promoted.rowCount) return res.status(409).json({ error: 'Não foi possível ativar esta conta como proprietária.' });
      player.role = promoted.rows[0].role;
      player.game_data = promoted.rows[0].game_data;
    }
    return res.json({ token: issueToken(player), player: { username: player.username, role: player.role }, gameData: player.game_data });
  } catch (error) {
    console.error('login error:', error.message);
    return res.status(500).json({ error: 'Não foi possível entrar agora.' });
  }
});

app.get('/api/auth/me', requireDatabase, auth, async (req, res) => {
  const result = await pool.query('SELECT username, role, game_data FROM players WHERE id = $1', [req.user.id]);
  if (!result.rowCount) return res.status(401).json({ error: 'Conta não encontrada.' });
  const player = result.rows[0];
  res.json({ player: { username: player.username, role: player.role }, gameData: player.game_data });
});

app.post('/api/owner/claim', requireDatabase, auth, async (req, res) => {
  try {
    const setupKey = String(req.body && req.body.ownerSetupKey || '');
    const ownerKey = String(process.env.OWNER_SETUP_KEY || '');
    if (!ownerKey) return res.status(503).json({ error: 'A configuração inicial do proprietário ainda não foi ativada no Render.' });
    if (!setupKey || setupKey !== ownerKey) return res.status(403).json({ error: 'Código de configuração do proprietário inválido.' });
    if (String(req.user.username || '').trim().toLowerCase() !== OWNER_USERNAME) {
      return res.status(403).json({ error: 'Somente o nome de usuário definido em OWNER_USERNAME pode ativar o painel.' });
    }
    const existingOwner = await pool.query("SELECT id FROM players WHERE role = 'owner' LIMIT 1");
    if (existingOwner.rowCount && String(existingOwner.rows[0].id) !== req.user.id) {
      return res.status(409).json({ error: 'A conta proprietária já foi configurada.' });
    }
    const promoted = await pool.query(
      "UPDATE players SET role = 'owner', updated_at = NOW() WHERE id = $1 AND role = 'player' RETURNING id, username, role, game_data",
      [req.user.id]
    );
    if (!promoted.rowCount) {
      const current = await pool.query('SELECT username, role, game_data FROM players WHERE id = $1', [req.user.id]);
      if (current.rowCount && current.rows[0].role === 'owner') {
        return res.json({ player: { username: current.rows[0].username, role: 'owner' }, gameData: current.rows[0].game_data });
      }
      return res.status(409).json({ error: 'Não foi possível ativar esta conta como proprietária.' });
    }
    const player = promoted.rows[0];
    return res.json({ player: { username: player.username, role: player.role }, gameData: player.game_data });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'A conta proprietária já foi configurada.' });
    console.error('owner claim error:', error.message);
    return res.status(500).json({ error: 'Não foi possível ativar o painel do proprietário.' });
  }
});

app.put('/api/game/save', requireDatabase, auth, async (req, res) => {
  try {
    const data = req.body && req.body.gameData;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return res.status(400).json({ error: 'Dados de jogo inválidos.' });
    const safeData = JSON.parse(JSON.stringify(data));
    if (req.user.role === 'owner') {
      safeData.prog = safeData.prog && typeof safeData.prog === 'object' ? safeData.prog : {};
      safeData.prog.moedas = 999999999;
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

app.get('/api/owner/players', requireDatabase, auth, ownerOnly, async (_req, res) => {
  try {
    const result = await pool.query(`SELECT id, username, role,
      (is_banned AND (ban_until IS NULL OR ban_until > NOW())) AS is_banned,
      ban_until, ban_reason, created_at, updated_at,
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
    res.status(500).json({ error: 'Não foi possível atualizar o saldo.' });
  }
});

app.patch('/api/owner/players/:id/ban', requireDatabase, auth, ownerOnly, async (req, res) => {
  const banned = req.body && req.body.banned;
  if (typeof banned !== 'boolean') return res.status(400).json({ error: 'Estado de banimento inválido.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query('SELECT id, username, role, is_banned, ban_until FROM players WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!found.rowCount || found.rows[0].role === 'owner') {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Jogador não encontrado ou não pode ser moderado.' });
    }
    const player = found.rows[0];
    if (!banned) {
      if (player.is_banned) {
        await client.query("UPDATE players SET is_banned = FALSE, ban_until = NULL, ban_reason = NULL, banned_by = NULL, updated_at = NOW() WHERE id = $1", [player.id]);
        await client.query("INSERT INTO ban_history (player_id, player_username, action, reason, admin_id, admin_username) VALUES ($1,$2,'unban',$3,$4,$5)",
          [player.id, player.username, 'Desbanimento manual pelo painel ADM', req.user.id, req.user.username]);
      }
      await client.query('COMMIT');
      return res.json({ ok: true, banned: false });
    }
    const permanent = req.body.permanent === true;
    const durationMinutes = Number(req.body.durationMinutes);
    const reason = String(req.body.reason || '').trim();
    if (!reason || reason.length < 3) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Informe um motivo com pelo menos 3 caracteres.' });
    }
    if (reason.length > 240) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'O motivo pode ter no máximo 240 caracteres.' });
    }
    if (!permanent && (!Number.isSafeInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 5256000)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Escolha uma duração entre 1 minuto e 10 anos, ou banimento permanente.' });
    }
    const result = await client.query(
      `UPDATE players SET is_banned = TRUE,
        ban_until = CASE WHEN $2::boolean THEN NULL ELSE NOW() + ($3::integer * INTERVAL '1 minute') END,
        ban_reason = $4, banned_by = $5, updated_at = NOW()
        WHERE id = $6 AND role <> 'owner' RETURNING id, username, ban_until, ban_reason`,
      [permanent, permanent ? null : durationMinutes, reason, req.user.id, req.params.id]
    );
    if (!result.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Jogador não encontrado ou não pode ser banido.' });
    }
    const bannedPlayer = result.rows[0];
    await client.query("INSERT INTO ban_history (player_id, player_username, action, reason, expires_at, admin_id, admin_username) VALUES ($1,$2,'ban',$3,$4,$5,$6)",
      [bannedPlayer.id, bannedPlayer.username, reason, bannedPlayer.ban_until, req.user.id, req.user.username]);
    await client.query('COMMIT');
    return res.json({ ok: true, banned: true, player: bannedPlayer });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('owner ban error:', error.message);
    return res.status(500).json({ error: 'Não foi possível atualizar o banimento.' });
  } finally {
    client.release();
  }
});

app.get('/api/owner/ban-history', requireDatabase, auth, ownerOnly, async (_req, res) => {
  try {
    const result = await pool.query(`SELECT id, player_username, action, reason, expires_at, admin_username, created_at
      FROM ban_history ORDER BY created_at DESC LIMIT 100`);
    res.json({ history: result.rows });
  } catch (error) {
    console.error('owner ban history error:', error.message);
    res.status(500).json({ error: 'Não foi possível carregar o histórico de moderação.' });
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
