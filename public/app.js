// ═══════════════════════════════════════════════════════════════════════════
// WAIFU BATTLE V2 — CLIENT LOGIC
// ═══════════════════════════════════════════════════════════════════════════

const socket = io();

// DOM Elements
const screens = {
    splash: document.getElementById('splash-screen'),
    submission: document.getElementById('submission-screen'),
    battle: document.getElementById('battle-screen'),
    transition: document.getElementById('transition-screen'),
    champion: document.getElementById('champion-screen'),
};

const splash = {
    btnClassic: document.getElementById('btn-classic'),
    btnViewer: document.getElementById('btn-viewer'),
    tiktokUser: document.getElementById('tiktok-username'),
};

const subPhase = {
    url: document.getElementById('submit-url'),
    counter: document.getElementById('submission-counter'),
    grid: document.getElementById('submission-grid'),
    btnBegin: document.getElementById('btn-begin'),
    btnBack: document.getElementById('btn-back-splash'),
};

// BRACKET VIEW REMOVED

const battleView = {
    roundLabel: document.getElementById('round-label'),
    matchLabel: document.getElementById('match-label'),
    timerProgress: document.getElementById('timer-progress'),
    timerText: document.getElementById('timer-text'),
    vsContainer: document.getElementById('vs-container'),

    leftPanel: document.getElementById('left-panel'),
    leftImage: document.getElementById('left-image'),
    leftName: document.getElementById('left-name'),
    leftAnime: document.getElementById('left-anime'),
    leftCount: document.getElementById('left-count'),
    leftFill: document.getElementById('left-fill'),
    leftPct: document.getElementById('left-pct'),

    rightPanel: document.getElementById('right-panel'),
    rightImage: document.getElementById('right-image'),
    rightName: document.getElementById('right-name'),
    rightAnime: document.getElementById('right-anime'),
    rightCount: document.getElementById('right-count'),
    rightFill: document.getElementById('right-fill'),
    rightPct: document.getElementById('right-pct'),

    voteTotal: document.getElementById('vote-total'),
    voteDivider: document.getElementById('vote-divider'),
};

const transView = {
    round: document.getElementById('transition-round'),
};

const champView = {
    image: document.getElementById('champion-image'),
    name: document.getElementById('champion-name'),
    anime: document.getElementById('champion-anime'),
};

// ─── Audio System ────────────────────────────────────────────────────────────
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
let bgmOsc = null;
let bgmGain = null;
let isMuted = false;

function playTone(freq, type, duration, vol) {
    if (isMuted) return;
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    gain.gain.setValueAtTime(vol, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
}

function playVoteSound(side) {
    if (side === 'left') playTone(880, 'sine', 0.2, 0.1); // A5
    else playTone(1046.5, 'sine', 0.2, 0.1); // C6
}

function playTickSound(urgent = false) {
    playTone(urgent ? 440 : 220, 'square', 0.1, urgent ? 0.15 : 0.05);
}

function playWhooshSound() {
    playTone(100, 'triangle', 0.5, 0.3);
}

function playFanfare() {
    playTone(523.25, 'square', 0.2, 0.2); // C5
    setTimeout(() => playTone(659.25, 'square', 0.2, 0.2), 200); // E5
    setTimeout(() => playTone(783.99, 'square', 0.4, 0.2), 400); // G5
}

function startBGM() {
    if (bgmOsc) return;
    if (isMuted) return;
    if (audioCtx.state === 'suspended') audioCtx.resume();
    bgmOsc = audioCtx.createOscillator();
    bgmGain = audioCtx.createGain();
    bgmOsc.type = 'sine';
    bgmOsc.frequency.setValueAtTime(55, audioCtx.currentTime); // Low A1 drone
    bgmGain.gain.setValueAtTime(0.05, audioCtx.currentTime);
    bgmOsc.connect(bgmGain);
    bgmGain.connect(audioCtx.destination);
    bgmOsc.start();
}

function stopBGM() {
    if (bgmOsc) {
        bgmGain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 1);
        bgmOsc.stop(audioCtx.currentTime + 1);
        bgmOsc = null;
    }
}

// ─── Particle System ─────────────────────────────────────────────────────────
const canvas = document.getElementById('particles');
const ctx = canvas.getContext('2d');
let particles = [];
let animFrame;

function initParticles() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    particles = Array.from({ length: 50 }, () => ({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        vx: (Math.random() - 0.5) * 0.5,
        vy: -Math.random() * 0.5 - 0.2,
        r: Math.random() * 2 + 1,
        alpha: Math.random() * 0.5 + 0.1
    }));
}

function drawParticles() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    particles.forEach(p => {
        p.x += p.vx;
        p.y += p.vy;
        if (p.y < 0) {
            p.y = canvas.height;
            p.x = Math.random() * canvas.width;
        }
        ctx.fillStyle = `rgba(255, 255, 255, ${p.alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
    });
    animFrame = requestAnimationFrame(drawParticles);
}

window.addEventListener('resize', initParticles);
initParticles();
drawParticles();

function createConfetti() {
    const container = document.getElementById('confetti-container');
    const colors = ['#ff2d7b', '#00e5ff', '#b44dff', '#ffd700', '#00ff88'];
    for (let i = 0; i < 150; i++) {
        const c = document.createElement('div');
        c.style.position = 'absolute';
        c.style.width = '10px';
        c.style.height = '10px';
        c.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
        c.style.left = Math.random() * 100 + 'vw';
        c.style.top = -20 + 'px';
        c.style.animation = `confettiFall ${Math.random() * 3 + 2}s linear forwards`;
        container.appendChild(c);
    }
}

// ─── UI Helpers ──────────────────────────────────────────────────────────────
function showScreen(screenId) {
    Object.values(screens).forEach(s => s.classList.add('hidden'));
    if (screens[screenId]) screens[screenId].classList.remove('hidden');
    
    // Manage exit button visibility
    const exitBtn = document.getElementById('btn-exit-global');
    if (exitBtn) {
        if (screenId === 'splash') {
            exitBtn.classList.add('hidden');
        } else {
            exitBtn.classList.remove('hidden');
        }
    }
}

function updateTimerUI(seconds) {
    battleView.timerText.textContent = seconds;
    const progress = (seconds / 30) * 339.292; // Assuming ROUND_DURATION is 30
    battleView.timerProgress.style.strokeDashoffset = 339.292 - progress;

    if (seconds <= 5 && seconds > 0) {
        battleView.timerProgress.classList.add('urgent');
        battleView.timerText.classList.add('urgent');
        playTickSound(true);
    } else {
        battleView.timerProgress.classList.remove('urgent');
        battleView.timerText.classList.remove('urgent');
        if (seconds > 0) playTickSound(false);
    }
}

function updateVotes(votes) {
    const total = votes.left + votes.right;
    battleView.voteTotal.textContent = `${total} VOTE${total !== 1 ? 'S' : ''}`;
    
    battleView.leftCount.textContent = votes.left;
    battleView.rightCount.textContent = votes.right;

    let leftPct = 50, rightPct = 50;
    if (total > 0) {
        leftPct = Math.round((votes.left / total) * 100);
        rightPct = 100 - leftPct;
    }

    battleView.leftPct.textContent = `${leftPct}%`;
    battleView.rightPct.textContent = `${rightPct}%`;
    
    battleView.leftFill.style.width = `${leftPct}%`;
    battleView.rightFill.style.width = `${rightPct}%`;
    battleView.voteDivider.style.left = `${leftPct}%`;
}

function showVotePopup(side, userId) {
    const popup = document.createElement('div');
    popup.className = 'vote-popup';
    popup.textContent = side === 'left' ? '1️⃣' : '2️⃣';
    popup.style.color = side === 'left' ? 'var(--neon-pink)' : 'var(--neon-cyan)';
    
    const panel = side === 'left' ? battleView.leftPanel : battleView.rightPanel;
    const rect = panel.getBoundingClientRect();
    
    popup.style.left = `${rect.left + Math.random() * rect.width}px`;
    popup.style.top = `${rect.top + rect.height * 0.8}px`;
    
    document.getElementById('vote-particles').appendChild(popup);
    setTimeout(() => popup.remove(), 1200);
}

// ─── Bracket Rendering Removed ──────────────────────────────

// ─── Socket Event Listeners ──────────────────────────────────────────────────
// Initial connection setup
socket.on('connect', () => {
    subPhase.url.textContent = window.location.host + '/submit';
});

// Splash screen interactions
splash.btnClassic.addEventListener('click', () => {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    playWhooshSound();
    const username = splash.tiktokUser.value.trim().replace('@', '');
    socket.emit('start_classic', { username });
});

splash.btnViewer.addEventListener('click', () => {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    playWhooshSound();
    const username = splash.tiktokUser.value.trim().replace('@', '');
    socket.emit('start_viewer_battle', { username });
});

// Submission Phase
socket.on('submission_phase', (data) => {
    showScreen('submission');
    updateSubmissionGrid(data.submissions);
});

socket.on('submission_update', (data) => {
    if (screens.submission.classList.contains('hidden')) return;
    subPhase.counter.textContent = `${data.count} / 16`;
    updateSubmissionGrid(data.submissions);
    
    subPhase.btnBegin.disabled = data.count < 2;
});

function updateSubmissionGrid(submissions) {
    subPhase.grid.innerHTML = '';
    for (let i = 0; i < 16; i++) {
        const slot = document.createElement('div');
        slot.className = 'sub-slot ' + (submissions[i] ? 'filled' : 'empty');
        
        if (submissions[i]) {
            const img = document.createElement('img');
            img.src = submissions[i].image;
            img.className = 'sub-image';
            const name = document.createElement('div');
            name.className = 'sub-name';
            name.textContent = submissions[i].name;
            slot.appendChild(img);
            slot.appendChild(name);
        } else {
            const num = document.createElement('div');
            num.className = 'slot-number';
            num.textContent = i + 1;
            slot.appendChild(num);
        }
        subPhase.grid.appendChild(slot);
    }
}

subPhase.btnBegin.addEventListener('click', () => {
    playWhooshSound();
    socket.emit('begin_battles');
});

subPhase.btnBack.addEventListener('click', () => {
    playWhooshSound();
    socket.emit('reset_tournament');
});

// BRACKET OVERVIEW REMOVED

// Battle Started
socket.on('battle_start', (data) => {
    showScreen('battle');
    startBGM();

    // Populate data
    battleView.roundLabel.textContent = data.roundName;
    battleView.matchLabel.textContent = `MATCH ${data.matchNumber} / ${data.totalMatches}`;
    
    battleView.leftName.textContent = data.left.name;
    battleView.leftAnime.textContent = data.left.anime;
    battleView.leftImage.src = data.left.image;

    battleView.rightName.textContent = data.right.name;
    battleView.rightAnime.textContent = data.right.anime;
    battleView.rightImage.src = data.right.image;

    // Reset UI
    updateVotes({ left: 0, right: 0 });
    updateTimerUI(data.timer);

    // Animations
    battleView.leftPanel.style.animation = 'none';
    battleView.rightPanel.style.animation = 'none';
    battleView.vsContainer.style.animation = 'none';
    
    void battleView.leftPanel.offsetWidth; // Trigger reflow
    
    battleView.leftPanel.style.animation = '';
    battleView.rightPanel.style.animation = '';
    battleView.vsContainer.classList.add('vs-entrance');
    setTimeout(() => battleView.vsContainer.classList.remove('vs-entrance'), 700);
});

// Timer Updates
socket.on('timer_tick', (data) => {
    updateTimerUI(data.timer);
});

// Vote Updates
socket.on('vote_update', (data) => {
    updateVotes(data.votes);
    playVoteSound(data.side);
    showVotePopup(data.side, data.userId);
});

// Battle End
socket.on('battle_end', (data) => {
    // Keep final state until transition
    updateVotes(data.votes);
});

// Round Transition
socket.on('round_transition', (data) => {
    playWhooshSound();
    showScreen('transition');
    transView.round.textContent = data.roundName;
});

// Tournament Champion
socket.on('tournament_champion', (data) => {
    stopBGM();
    playFanfare();
    showScreen('champion');
    
    champView.name.textContent = data.champion.name;
    champView.anime.textContent = data.champion.anime;
    champView.image.src = data.champion.image;
    
    createConfetti();
});

// Sync State on reconnect
socket.on('game_state', (state) => {
    if (state.phase === 'splash') showScreen('splash');
    else if (state.phase === 'submitting') {
        showScreen('submission');
        updateSubmissionGrid(state.submissions);
    }
    // For other phases, we let the normal flow handle it or just show a message.
});

// ─── Keyboard Testing ────────────────────────────────────────────────────────
document.addEventListener('keydown', (e) => {
    if (screens.battle.classList.contains('hidden')) return;
    if (e.key === '1') socket.emit('manual_vote', { side: 'left' });
    if (e.key === '2') socket.emit('manual_vote', { side: 'right' });
});

// ─── Window Controls (Double click to reset) ─────────────────────────────────
document.addEventListener('dblclick', (e) => {
    // Hidden shortcut to reset tournament (click top left corner)
    if (e.clientX < 50 && e.clientY < 50) {
        if(confirm('Reset Tournament?')) socket.emit('reset_tournament');
    }
});
socket.on('game_reset', () => {
    stopBGM();
    showScreen('splash');
});

// Global Controls Event Listeners
const btnMuteGlobal = document.getElementById('btn-mute-global');
const btnExitGlobal = document.getElementById('btn-exit-global');

function toggleMute() {
    isMuted = !isMuted;
    const muteIcon = document.querySelector('#btn-mute-global .mute-icon');
    if (isMuted) {
        muteIcon.textContent = '🔇';
        btnMuteGlobal.classList.add('muted');
        stopBGM();
    } else {
        muteIcon.textContent = '🔊';
        btnMuteGlobal.classList.remove('muted');
        if (!screens.battle.classList.contains('hidden')) {
            startBGM();
        }
    }
}

btnMuteGlobal.addEventListener('click', () => {
    toggleMute();
});

btnExitGlobal.addEventListener('click', () => {
    if (confirm('Exit tournament and return to main screen?')) {
        socket.emit('reset_tournament');
    }
});
