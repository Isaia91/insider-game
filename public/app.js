const socket = io();

const state = {
  mode: 'online', // 'online' | 'solo'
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
  soloSetup: document.getElementById('screen-solo-setup'),
  soloPass: document.getElementById('screen-solo-pass'),
  soloTimerSetup: document.getElementById('screen-solo-timer-setup'),
  soloVotePass: document.getElementById('screen-solo-vote-pass'),
  soloVoteChoose: document.getElementById('screen-solo-vote-choose'),
};

function showScreen(name) {
  Object.values(screens).forEach((el) => el.classList.add('hidden'));
  screens[name].classList.remove('hidden');
  document.getElementById('btn-home').classList.toggle('hidden', name === 'home');
}

document.getElementById('btn-home').addEventListener('click', () => {
  location.reload();
});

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

function applyRoleCard(role, word) {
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
}

socket.on('roleAssigned', ({ role, word }) => {
  state.role = role;
  applyRoleCard(role, word);
  document.getElementById('btn-role-seen').disabled = false;
  showScreen('reveal');
});

document.getElementById('btn-role-seen').addEventListener('click', () => {
  document.getElementById('btn-role-seen').disabled = true;
  if (state.mode === 'solo') {
    soloAdvanceAfterReveal();
    return;
  }
  socket.emit('roleSeen');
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
        if (state.mode === 'solo') {
          soloTimeUp();
        } else {
          socket.emit('timeUp');
        }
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
  if (state.mode === 'solo') {
    soloWordFound();
    return;
  }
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

function renderResults(result) {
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

  document.getElementById('btn-new-round').classList.toggle('hidden', state.mode === 'online' ? !state.isHost : false);
  document.getElementById('btn-solo-new-game').classList.toggle('hidden', state.mode !== 'solo');
  document.getElementById('new-round-wait-hint').classList.toggle('hidden', state.mode !== 'online' || state.isHost);

  showScreen('results');
}

socket.on('roundEnded', renderResults);

document.getElementById('btn-new-round').addEventListener('click', () => {
  if (state.mode === 'solo') {
    soloReplaySamePlayers();
    return;
  }
  socket.emit('newRound');
});

document.getElementById('btn-solo-new-game').addEventListener('click', () => {
  soloBackToSetup();
});

socket.on('returnToLobby', () => {
  state.role = null;
  showScreen('lobby');
});

socket.on('errorMsg', (message) => showError(message));

// --- Mode solo (1 seul téléphone) ---

const solo = {
  categories: {},
  players: [], // [{ name, role }]
  category: null,
  word: null,
  masterIndex: null,
  insiderIndex: null,
  revealIndex: 0,
  timerDuration: 300,
  voteOrder: [],
  voteTurn: 0,
  votes: new Map(), // voterIndex -> targetIndex
};

document.getElementById('btn-solo-mode').addEventListener('click', async () => {
  state.mode = 'solo';
  if (Object.keys(solo.categories).length === 0) {
    try {
      const res = await fetch('/api/categories');
      solo.categories = await res.json();
    } catch (e) {
      showError('Impossible de charger les catégories.');
      return;
    }
  }
  resetSoloSetupScreen();
  showScreen('soloSetup');
});

function resetSoloSetupScreen() {
  document.getElementById('solo-count-section').classList.remove('hidden');
  document.getElementById('solo-names-section').classList.add('hidden');
  document.getElementById('solo-player-count').value = 4;
}

document.getElementById('btn-solo-count-next').addEventListener('click', () => {
  const count = Number(document.getElementById('solo-player-count').value);
  if (!count || count < 3) return showError('Il faut au moins 3 joueurs.');
  if (count > 12) return showError('12 joueurs maximum.');

  const inputsContainer = document.getElementById('solo-name-inputs');
  inputsContainer.innerHTML = '';
  for (let i = 1; i <= count; i++) {
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 20;
    input.placeholder = `Joueur ${i}`;
    input.className = 'solo-name-input';
    inputsContainer.appendChild(input);
  }

  const select = document.getElementById('solo-select-category');
  select.innerHTML = '';
  Object.keys(solo.categories).forEach((cat) => {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    select.appendChild(opt);
  });

  document.getElementById('solo-count-section').classList.add('hidden');
  document.getElementById('solo-names-section').classList.remove('hidden');
});

document.getElementById('btn-solo-start-round').addEventListener('click', () => {
  const nameInputs = Array.from(document.querySelectorAll('.solo-name-input'));
  const names = nameInputs.map((input, i) => input.value.trim() || `Joueur ${i + 1}`);
  const category = document.getElementById('solo-select-category').value;
  const words = solo.categories[category];
  if (!words) return showError('Catégorie invalide.');

  solo.players = names.map((name) => ({ name, role: null }));
  solo.category = category;
  solo.word = words[Math.floor(Math.random() * words.length)];

  const order = solo.players.map((_, i) => i).sort(() => Math.random() - 0.5);
  solo.masterIndex = order[0];
  solo.insiderIndex = order[1];
  solo.players.forEach((p, i) => {
    p.role = i === solo.masterIndex ? 'master' : i === solo.insiderIndex ? 'insider' : 'commoner';
  });

  solo.revealIndex = 0;
  showSoloPass();
});

function showSoloPass() {
  const player = solo.players[solo.revealIndex];
  document.getElementById('solo-pass-name').textContent = player.name;
  showScreen('soloPass');
}

document.getElementById('btn-solo-pass-continue').addEventListener('click', () => {
  const player = solo.players[solo.revealIndex];
  applyRoleCard(player.role, player.role === 'commoner' ? '' : solo.word);
  document.getElementById('btn-role-seen').disabled = false;
  showScreen('reveal');
});

function soloAdvanceAfterReveal() {
  solo.revealIndex++;
  if (solo.revealIndex < solo.players.length) {
    showSoloPass();
  } else {
    showSoloTimerSetup();
  }
}

function showSoloTimerSetup() {
  document.getElementById('solo-master-name').textContent = solo.players[solo.masterIndex].name;
  showScreen('soloTimerSetup');
}

document.querySelectorAll('.solo-duration-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.solo-duration-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    solo.timerDuration = Number(btn.dataset.duration);
  });
});

document.getElementById('btn-solo-start-game').addEventListener('click', () => {
  showScreen('playingMaster');
  document.getElementById('btn-word-found').disabled = false;
  startTimer(Date.now() + solo.timerDuration * 1000);
});

function soloWordFound() {
  startSoloVoting();
}

function soloTimeUp() {
  finalizeSoloRound({ timeout: true });
}

function startSoloVoting() {
  solo.votes = new Map();
  solo.voteOrder = solo.players.map((_, i) => i);
  solo.voteTurn = 0;
  showSoloVotePass();
}

function showSoloVotePass() {
  const voterIndex = solo.voteOrder[solo.voteTurn];
  document.getElementById('solo-vote-pass-name').textContent = solo.players[voterIndex].name;
  showScreen('soloVotePass');
}

document.getElementById('btn-solo-vote-pass-continue').addEventListener('click', () => {
  const voterIndex = solo.voteOrder[solo.voteTurn];
  const list = document.getElementById('solo-vote-list');
  list.innerHTML = '';

  solo.players.forEach((p, i) => {
    if (i === voterIndex || i === solo.masterIndex) return;
    const li = document.createElement('li');
    li.textContent = p.name;
    li.addEventListener('click', () => {
      solo.votes.set(voterIndex, i);
      solo.voteTurn++;
      if (solo.voteTurn < solo.voteOrder.length) {
        showSoloVotePass();
      } else {
        finalizeSoloRound({ timeout: false });
      }
    });
    list.appendChild(li);
  });

  showScreen('soloVoteChoose');
});

function finalizeSoloRound({ timeout }) {
  const masterName = solo.players[solo.masterIndex].name;
  const insiderName = solo.players[solo.insiderIndex].name;

  if (timeout) {
    renderResults({
      outcome: 'timeout',
      word: solo.word,
      category: solo.category,
      insiderId: solo.insiderIndex,
      insiderName,
      masterName,
      votes: [],
    });
    return;
  }

  const counts = solo.players.map(() => 0);
  solo.votes.forEach((targetIndex) => {
    counts[targetIndex]++;
  });

  let maxVotes = -1;
  let topIndexes = [];
  counts.forEach((c, i) => {
    if (c > maxVotes) {
      maxVotes = c;
      topIndexes = [i];
    } else if (c === maxVotes) {
      topIndexes.push(i);
    }
  });
  const caught = maxVotes > 0 && topIndexes.length === 1 && topIndexes[0] === solo.insiderIndex;

  const votes = solo.players
    .map((p, i) => ({ id: i, name: p.name, votes: counts[i] }))
    .sort((a, b) => b.votes - a.votes);

  renderResults({
    outcome: caught ? 'insider_caught' : 'insider_escaped',
    word: solo.word,
    category: solo.category,
    insiderId: solo.insiderIndex,
    insiderName,
    masterName,
    votes,
  });
}

function soloReplaySamePlayers() {
  const words = solo.categories[solo.category];
  solo.word = words[Math.floor(Math.random() * words.length)];

  const order = solo.players.map((_, i) => i).sort(() => Math.random() - 0.5);
  solo.masterIndex = order[0];
  solo.insiderIndex = order[1];
  solo.players.forEach((p, i) => {
    p.role = i === solo.masterIndex ? 'master' : i === solo.insiderIndex ? 'insider' : 'commoner';
  });

  solo.revealIndex = 0;
  showSoloPass();
}

function soloBackToSetup() {
  resetSoloSetupScreen();
  showScreen('soloSetup');
}
