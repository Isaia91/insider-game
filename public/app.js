const socket = io();

const state = {
  playerId: null,
  roomCode: null,
  isHost: false,
  role: null, // 'master' | 'insider' | 'commoner'
  categories: [],
};

let timerInterval = null;

const screens = {
  home: document.getElementById('screen-home'),
  lobby: document.getElementById('screen-lobby'),
  reveal: document.getElementById('screen-reveal'),
  waiting: document.getElementById('screen-waiting'),
  playingMaster: document.getElementById('screen-playing-master'),
  playingOther: document.getElementById('screen-playing-other'),
  voting: document.getElementById('screen-voting'),
  results: document.getElementById('screen-results'),
};

function showScreen(name) {
  Object.values(screens).forEach((el) => el.classList.add('hidden'));
  screens[name].classList.remove('hidden');
}

function showError(message) {
  const banner = document.getElementById('error-banner');
  banner.textContent = message;
  banner.classList.remove('hidden');
  setTimeout(() => banner.classList.add('hidden'), 4000);
}

// --- Accueil ---

document.getElementById('btn-create').addEventListener('click', () => {
  const name = document.getElementById('input-name').value.trim();
  if (!name) return showError('Entre ton prénom.');

  socket.emit('createRoom', { name }, (res) => {
    if (!res.ok) return showError(res.error || 'Erreur');
    onJoined(res);
  });
});

document.getElementById('btn-join').addEventListener('click', () => {
  const name = document.getElementById('input-name').value.trim();
  const code = document.getElementById('input-code').value.trim().toUpperCase();
  if (!name) return showError('Entre ton prénom.');
  if (!code) return showError('Entre le code de la partie.');

  socket.emit('joinRoom', { name, code }, (res) => {
    if (!res.ok) return showError(res.error || 'Erreur');
    onJoined(res);
  });
});

function onJoined(res) {
  state.playerId = res.playerId;
  state.roomCode = res.code;
  state.isHost = res.isHost;
  state.categories = res.categories;

  document.getElementById('room-code').textContent = res.code;

  const select = document.getElementById('select-category');
  select.innerHTML = '';
  state.categories.forEach((cat) => {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    select.appendChild(opt);
  });

  document.getElementById('host-controls').classList.toggle('hidden', !state.isHost);
  document.getElementById('lobby-wait-hint').classList.toggle('hidden', state.isHost);

  showScreen('lobby');
}

// --- Lobby (hôte) ---

document.getElementById('btn-start-round').addEventListener('click', () => {
  const category = document.getElementById('select-category').value;
  socket.emit('startRound', { category });
});

socket.on('players', (players) => {
  const list = document.getElementById('player-list');
  list.innerHTML = '';
  players.forEach((p) => {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = p.name + (p.connected ? '' : ' (déconnecté)');
    const tag = document.createElement('span');
    tag.className = 'player-tag' + (p.seenRole ? ' ready' : '');
    tag.textContent = p.seenRole ? 'Prêt' : '';
    li.appendChild(name);
    li.appendChild(tag);
    list.appendChild(li);
  });
});

// --- Révélation du rôle ---

socket.on('roleAssigned', ({ role, word }) => {
  state.role = role;

  const title = document.getElementById('role-title');
  const wordEl = document.getElementById('role-word');
  const desc = document.getElementById('role-desc');

  if (role === 'master') {
    title.textContent = '🎩 Tu es le MAÎTRE';
    wordEl.textContent = word;
    desc.textContent = 'Tu connais le mot. Réponds aux questions des autres joueurs par oui ou par non.';
  } else if (role === 'insider') {
    title.textContent = '🕶️ Tu es l\'INSIDER';
    wordEl.textContent = word;
    desc.textContent = 'Tu connais le mot mais tu dois le garder secret. Aide discrètement le groupe sans te faire démasquer.';
  } else {
    title.textContent = '🙂 Tu es un CITOYEN';
    wordEl.textContent = '';
    desc.textContent = 'Tu ne connais pas le mot. Pose des questions au Maître pour le deviner avant la fin du temps.';
  }

  document.getElementById('btn-role-seen').disabled = false;
  showScreen('reveal');
});

document.getElementById('btn-role-seen').addEventListener('click', () => {
  socket.emit('roleSeen');
  document.getElementById('btn-role-seen').disabled = true;
  showScreen('waiting');
});

// --- Attente / lancement ---

let selectedDuration = 300;

document.querySelectorAll('.duration-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.duration-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    selectedDuration = Number(btn.dataset.duration);
  });
});

document.getElementById('btn-start-game').addEventListener('click', () => {
  socket.emit('startGame', { duration: selectedDuration });
});

socket.on('readiness', ({ seenCount, total, allSeen }) => {
  document.getElementById('readiness-count').textContent = `${seenCount} / ${total}`;

  const masterControls = document.getElementById('master-launch-controls');
  const isMaster = state.role === 'master';
  masterControls.classList.toggle('hidden', !isMaster);
  document.getElementById('btn-start-game').disabled = !allSeen;
});

// --- Partie en cours ---

socket.on('gameStarted', ({ endAt }) => {
  showScreen('playingMaster');
  document.getElementById('btn-word-found').disabled = false;
  startTimer(endAt);
});

socket.on('gameRunning', () => {
  showScreen('playingOther');
});

let timeUpSent = false;

function startTimer(endAt) {
  const timerEl = document.getElementById('timer');
  timeUpSent = false;

  function tick() {
    const remainingMs = Math.max(0, endAt - Date.now());
    const totalSeconds = Math.ceil(remainingMs / 1000);
    const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
    const seconds = String(totalSeconds % 60).padStart(2, '0');
    timerEl.textContent = `${minutes}:${seconds}`;

    if (remainingMs <= 0) {
      clearInterval(timerInterval);
      if (!timeUpSent) {
        timeUpSent = true;
        socket.emit('timeUp');
      }
    }
  }

  if (timerInterval) clearInterval(timerInterval);
  tick();
  timerInterval = setInterval(tick, 250);
}

document.getElementById('btn-word-found').addEventListener('click', () => {
  if (timerInterval) clearInterval(timerInterval);
  document.getElementById('btn-word-found').disabled = true;
  socket.emit('wordFound');
});

// --- Vote pour démasquer l'Insider ---

let hasVoted = false;

socket.on('startVoting', (players) => {
  hasVoted = false;
  const list = document.getElementById('vote-list');
  list.innerHTML = '';

  players
    .filter((p) => p.id !== state.playerId)
    .forEach((p) => {
      const li = document.createElement('li');
      li.textContent = p.name;
      li.dataset.playerId = p.id;
      li.addEventListener('click', () => {
        if (hasVoted) return;
        hasVoted = true;
        list.querySelectorAll('li').forEach((el) => el.classList.add('disabled'));
        li.classList.add('selected');
        socket.emit('submitVote', { votedForId: p.id });
      });
      list.appendChild(li);
    });

  document.getElementById('vote-progress').textContent = `0 / ${players.length}`;
  document.getElementById('btn-force-end-voting').classList.toggle('hidden', state.role !== 'master');
  showScreen('voting');
});

socket.on('votingProgress', ({ votedCount, total }) => {
  document.getElementById('vote-progress').textContent = `${votedCount} / ${total}`;
});

document.getElementById('btn-force-end-voting').addEventListener('click', () => {
  socket.emit('forceEndVoting');
});

// --- Résultats de la manche ---

socket.on('roundEnded', (result) => {
  const title = document.getElementById('result-title');
  const wordEl = document.getElementById('result-word');
  const insiderEl = document.getElementById('result-insider');
  const votesList = document.getElementById('result-votes');

  title.classList.remove('win', 'lose');
  if (result.outcome === 'insider_caught') {
    title.textContent = '🎉 L\'Insider a été démasqué !';
    title.classList.add('win');
  } else if (result.outcome === 'insider_escaped') {
    title.textContent = '😈 L\'Insider s\'est échappé !';
    title.classList.add('lose');
  } else {
    title.textContent = '⏰ Temps écoulé !';
    title.classList.add('lose');
  }

  wordEl.textContent = `Le mot était "${result.word}" (${result.category})`;
  insiderEl.textContent = `L'Insider était ${result.insiderName}. Le Maître était ${result.masterName}.`;

  votesList.innerHTML = '';
  result.votes.forEach((v) => {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = v.name;
    const count = document.createElement('span');
    count.className = 'vote-count' + (v.id === result.insiderId ? ' is-insider' : '');
    count.textContent = `${v.votes} vote${v.votes === 1 ? '' : 's'}`;
    li.appendChild(name);
    li.appendChild(count);
    votesList.appendChild(li);
  });

  document.getElementById('btn-new-round').classList.toggle('hidden', !state.isHost);
  document.getElementById('new-round-wait-hint').classList.toggle('hidden', state.isHost);

  showScreen('results');
});

document.getElementById('btn-new-round').addEventListener('click', () => {
  socket.emit('newRound');
});

socket.on('returnToLobby', () => {
  state.role = null;
  showScreen('lobby');
});

socket.on('errorMsg', (message) => showError(message));
