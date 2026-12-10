const express = require('express');
const http = require('http');
const { ExpressPeerServer } = require('peer');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;

app.get('/health', (_req, res) => res.status(200).json({ ok: true, game: 'Ultima Queda' }));
app.use('/peerjs', ExpressPeerServer(server, { proxied: true, debug: false }));
app.use(express.static(__dirname, { extensions: ['html'] }));
app.get('*', (_req, res) => res.sendFile(__dirname + '/index.html'));

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Última Queda online na porta ${PORT}`);
});
