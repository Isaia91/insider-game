const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { CATEGORIES } = require('./words');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/api/categories', (req, res) => {
  res.json(CATEGORIES);
});

/** @type {Map<string, Room>} */
const rooms = new Map();

const ROOM_CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function generateRoomCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => ROOM_CODE_LETTERS[Math.floor(Math.random() * ROOM_CODE_LETTERS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function getRoomForSocket(socket) {
  const code = socket.data.roomCode;
  return code ? rooms.get(code) : null;
}

function publicPlayerList(room) {
  return room.players.map((p) => ({
    id: p.id,
    name: p.name,
    connected: p.connected,
    seenRole: p.seenRole,
  }));
}

function broadcastPlayers(room) {
  io.to(room.code).emit('players', publicPlayerList(room));
}

function broadcastReadiness(room) {
  const seenCount = room.players.filter((p) => p.seenRole).length;
  io.to(room.code).emit('readiness', {
    seenCount,
    total: room.players.length,
    allSeen: seenCount === room.players.length,
  });
}

function broadcastVotingProgress(room) {
  io.to(room.code).emit('votingProgress', {
    votedCount: room.votes.size,
    total: room.players.length,
  });
}

function finalizeVoting(room) {
  const counts = {};
  room.players.forEach((p) => {
    counts[p.id] = 0;
  });
  room.votes.forEach((votedForId) => {
    if (counts[votedForId] !== undefined) counts[votedForId]++;
  });

  let maxVotes = -1;
  let topIds = [];
  Object.entries(counts).forEach(([id, c]) => {
    if (c > maxVotes) {
      maxVotes = c;
      topIds = [id];
    } else if (c === maxVotes) {
      topIds.push(id);
    }
  });
  const caught = maxVotes > 0 && topIds.length === 1 && topIds[0] === room.insiderId;

  room.state = 'ended';

  const votes = room.players
    .map((p) => ({ id: p.id, name: p.name, votes: counts[p.id] }))
    .sort((a, b) => b.votes - a.votes);

  io.to(room.code).emit('roundEnded', {
    outcome: caught ? 'insider_caught' : 'insider_escaped',
    word: room.word,
    category: room.category,
    insiderId: room.insiderId,
    insiderName: room.players.find((p) => p.id === room.insiderId)?.name,
    masterName: room.players.find((p) => p.id === room.masterId)?.name,
    votes,
  });
}

io.on('connection', (socket) => {
  socket.on('createRoom', ({ name }, cb) => {
    const code = generateRoomCode();
    const player = { id: socket.id, name: String(name || 'Joueur').slice(0, 20), connected: true, seenRole: false, role: null };
    const room = {
      code,
      hostId: socket.id,
      players: [player],
      state: 'lobby', // lobby -> reveal -> playing
      category: null,
      word: null,
      masterId: null,
      insiderId: null,
      timerDuration: 5 * 60,
      votes: new Map(),
    };
    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;

    cb({ ok: true, code, playerId: socket.id, isHost: true, categories: Object.keys(CATEGORIES) });
    broadcastPlayers(room);
  });

  socket.on('joinRoom', ({ code, name }, cb) => {
    const room = rooms.get(String(code || '').toUpperCase());
    if (!room) return cb({ ok: false, error: 'Partie introuvable.' });
    if (room.state !== 'lobby') return cb({ ok: false, error: 'La partie a déjà commencé.' });

    const player = { id: socket.id, name: String(name || 'Joueur').slice(0, 20), connected: true, seenRole: false, role: null };
    room.players.push(player);
    socket.join(room.code);
    socket.data.roomCode = room.code;

    cb({ ok: true, code: room.code, playerId: socket.id, isHost: false, categories: Object.keys(CATEGORIES) });
    broadcastPlayers(room);
  });

  socket.on('startRound', ({ category }) => {
    const room = getRoomForSocket(socket);
    if (!room || room.hostId !== socket.id) return;
    if (room.players.length < 3) {
      return socket.emit('errorMsg', 'Il faut au moins 3 joueurs pour lancer une manche.');
    }
    const words = CATEGORIES[category];
    if (!words) return socket.emit('errorMsg', 'Catégorie invalide.');

    const word = words[Math.floor(Math.random() * words.length)];
    const shuffled = [...room.players].sort(() => Math.random() - 0.5);
    const master = shuffled[0];
    const insider = shuffled[1];

    room.category = category;
    room.word = word;
    room.masterId = master.id;
    room.insiderId = insider.id;
    room.state = 'reveal';
    room.votes = new Map();

    room.players.forEach((p) => {
      p.seenRole = false;
      p.role = p.id === master.id ? 'master' : p.id === insider.id ? 'insider' : 'commoner';

      const payload = p.role === 'commoner' ? { role: 'commoner' } : { role: p.role, word };
      io.to(p.id).emit('roleAssigned', payload);
    });

    broadcastPlayers(room);
    broadcastReadiness(room);
  });

  socket.on('roleSeen', () => {
    const room = getRoomForSocket(socket);
    if (!room) return;
    const player = room.players.find((p) => p.id === socket.id);
    if (!player) return;

    player.seenRole = true;
    broadcastPlayers(room);
    broadcastReadiness(room);
  });

  socket.on('startGame', ({ duration }) => {
    const room = getRoomForSocket(socket);
    if (!room) return;
    if (room.masterId !== socket.id) {
      return socket.emit('errorMsg', 'Seul le Maître peut lancer la partie.');
    }
    if (!room.players.every((p) => p.seenRole)) {
      return socket.emit('errorMsg', 'Tout le monde doit avoir vu son rôle avant de lancer.');
    }

    room.timerDuration = Number(duration) > 0 ? Number(duration) : room.timerDuration;
    room.state = 'playing';
    const endAt = Date.now() + room.timerDuration * 1000;

    io.to(room.masterId).emit('gameStarted', { endAt, duration: room.timerDuration });
    room.players.forEach((p) => {
      if (p.id !== room.masterId) io.to(p.id).emit('gameRunning');
    });
  });

  socket.on('wordFound', () => {
    const room = getRoomForSocket(socket);
    if (!room || room.state !== 'playing' || room.masterId !== socket.id) return;

    room.state = 'voting';
    room.votes = new Map();
    io.to(room.code).emit(
      'startVoting',
      room.players.filter((p) => p.id !== room.masterId).map((p) => ({ id: p.id, name: p.name }))
    );
  });

  socket.on('timeUp', () => {
    const room = getRoomForSocket(socket);
    if (!room || room.state !== 'playing' || room.masterId !== socket.id) return;

    room.state = 'ended';
    io.to(room.code).emit('roundEnded', {
      outcome: 'timeout',
      word: room.word,
      category: room.category,
      insiderId: room.insiderId,
      insiderName: room.players.find((p) => p.id === room.insiderId)?.name,
      masterName: room.players.find((p) => p.id === room.masterId)?.name,
      votes: [],
    });
  });

  socket.on('submitVote', ({ votedForId }) => {
    const room = getRoomForSocket(socket);
    if (!room || room.state !== 'voting') return;
    const voter = room.players.find((p) => p.id === socket.id);
    const target = room.players.find((p) => p.id === votedForId);
    if (!voter || !target || target.id === voter.id || target.id === room.masterId) return;

    room.votes.set(socket.id, votedForId);
    broadcastVotingProgress(room);

    if (room.votes.size === room.players.length) finalizeVoting(room);
  });

  socket.on('forceEndVoting', () => {
    const room = getRoomForSocket(socket);
    if (!room || room.state !== 'voting' || room.masterId !== socket.id) return;
    finalizeVoting(room);
  });

  socket.on('newRound', () => {
    const room = getRoomForSocket(socket);
    if (!room || room.hostId !== socket.id) return;

    room.state = 'lobby';
    room.category = null;
    room.word = null;
    room.masterId = null;
    room.insiderId = null;
    room.votes = new Map();
    room.players.forEach((p) => {
      p.seenRole = false;
      p.role = null;
    });

    io.to(room.code).emit('returnToLobby');
    broadcastPlayers(room);
  });

  socket.on('disconnect', () => {
    const room = getRoomForSocket(socket);
    if (!room) return;
    const player = room.players.find((p) => p.id === socket.id);
    if (player) player.connected = false;
    broadcastPlayers(room);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Insider game server running on http://0.0.0.0:${PORT}`);
});
