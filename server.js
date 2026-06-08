const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

// ─── TikTok Live Connector ───────────────────────────────────────────────────
let TikTokLiveConnection;
try {
    const tiktok = require('tiktok-live-connector');
    TikTokLiveConnection = tiktok.TikTokLiveConnection || tiktok.WebcastPushConnection;
} catch (e) {
    console.warn('⚠️  tiktok-live-connector not available. Running in DEMO mode.');
    TikTokLiveConnection = null;
}

// ─── Config ──────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
// We will dynamically set the TikTok username now
const ROUND_DURATION = 30;
const TRANSITION_DELAY = 4000;

// ─── Ensure upload directory exists ──────────────────────────────────────────
const UPLOAD_DIR = path.join(__dirname, 'public', 'images', 'submissions');
if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

// ─── Multer Setup for Image Uploads ──────────────────────────────────────────
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname) || '.png';
        const safeName = 'sub_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6) + ext;
        cb(null, safeName);
    }
});
const upload = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB max
    fileFilter: (req, file, cb) => {
        const allowed = /jpeg|jpg|png|gif|webp/;
        const ext = allowed.test(path.extname(file.originalname).toLowerCase());
        const mime = allowed.test(file.mimetype);
        cb(null, ext && mime);
    }
});

// ─── Preset Waifu Data ───────────────────────────────────────────────────────
const PRESET_WAIFUS = [
    { id: 1,  name: 'Zero Two',         anime: 'Darling in the Franxx',  image: '/images/waifu_01_zero_two.png' },
    { id: 2,  name: 'Rias Gremory',     anime: 'High School DxD',       image: '/images/waifu_02_rias.png' },
    { id: 3,  name: 'Mai Sakurajima',   anime: 'Bunny Girl Senpai',     image: '/images/waifu_03_mai.png' },
    { id: 4,  name: 'Makima',           anime: 'Chainsaw Man',          image: '/images/waifu_04_makima.png' },
    { id: 5,  name: 'Marin Kitagawa',   anime: 'My Dress-Up Darling',   image: '/images/waifu_05_marin.png' },
    { id: 6,  name: 'Yor Forger',       anime: 'Spy x Family',         image: '/images/waifu_06_yor.png' },
    { id: 7,  name: 'Rem',              anime: 'Re:Zero',               image: '/images/waifu_07_rem.png' },
    { id: 8,  name: 'Albedo',           anime: 'Overlord',              image: '/images/waifu_08_albedo.png' },
    { id: 9,  name: 'Mikasa Ackerman',  anime: 'Attack on Titan',       image: '/images/waifu_09_mikasa.png' },
    { id: 10, name: 'Nico Robin',       anime: 'One Piece',             image: '/images/waifu_10_robin.png' },
    { id: 11, name: 'Hinata Hyuga',     anime: 'Naruto Shippuden',      image: '/images/waifu_11_hinata.png' },
    { id: 12, name: 'Akeno Himejima',   anime: 'High School DxD',       image: '/images/waifu_12_akeno.png' },
    { id: 13, name: 'Nezuko Kamado',    anime: 'Demon Slayer',          image: '/images/waifu_13_nezuko.png' },
    { id: 14, name: 'Power',            anime: 'Chainsaw Man',          image: '/images/waifu_14_power.png' },
    { id: 15, name: 'Nami',             anime: 'One Piece',             image: '/images/waifu_15_nami.png' },
    { id: 16, name: 'Tsunade',          anime: 'Naruto',                image: '/images/waifu_16_tsunade.png' },
];

// ─── Tournament Seeding (proper bracket seeding) ─────────────────────────────
// Seeds 1v16, 8v9, 4v13, 5v12 on one side; 2v15, 7v10, 3v14, 6v11 on the other
const SEED_ORDER = [
    [0, 15], [7, 8], [3, 12], [4, 11],  // Left side of bracket
    [1, 14], [6, 9], [2, 13], [5, 10],  // Right side of bracket
];

function buildBracketFromWaifus(waifus) {
    const rounds = [];

    // Round 0: Round of 16 (or initial round)
    const r0 = [];
    if (waifus.length === 16) {
        for (const [a, b] of SEED_ORDER) {
            r0.push({ left: waifus[a], right: waifus[b], winner: null });
        }
    } else {
        // Handle non-16 counts: pair sequentially
        for (let i = 0; i < waifus.length; i += 2) {
            if (i + 1 < waifus.length) {
                r0.push({ left: waifus[i], right: waifus[i + 1], winner: null });
            } else {
                // Bye: auto-advance
                r0.push({ left: waifus[i], right: null, winner: waifus[i] });
            }
        }
    }
    rounds.push(r0);

    // Build empty future rounds
    let matchCount = r0.length;
    while (matchCount > 1) {
        matchCount = Math.ceil(matchCount / 2);
        const round = [];
        for (let i = 0; i < matchCount; i++) {
            round.push({ left: null, right: null, winner: null });
        }
        rounds.push(round);
    }

    return rounds;
}

function getRoundName(roundIndex, totalRounds) {
    if (totalRounds === 4) {
        return ['ROUND OF 16', 'QUARTER FINALS', 'SEMI FINALS', 'FINAL'][roundIndex] || `ROUND ${roundIndex + 1}`;
    } else if (totalRounds === 3) {
        return ['QUARTER FINALS', 'SEMI FINALS', 'FINAL'][roundIndex] || `ROUND ${roundIndex + 1}`;
    } else if (totalRounds === 2) {
        return ['SEMI FINALS', 'FINAL'][roundIndex] || `ROUND ${roundIndex + 1}`;
    } else if (totalRounds === 1) {
        return 'FINAL';
    }
    return `ROUND ${roundIndex + 1}`;
}

// ─── Game State ──────────────────────────────────────────────────────────────
const game = {
    mode: null,           // 'classic' | 'viewer_battle'
    phase: 'splash',      // 'splash' | 'submitting' | 'bracket_overview' | 'battling' | 'round_transition' | 'champion'
    bracket: [],          // Array of rounds, each round is array of matches
    currentRound: 0,
    currentMatch: 0,
    votes: { left: 0, right: 0 },
    voters: new Set(),
    timer: ROUND_DURATION,
    timerInterval: null,
    submissions: [],      // For viewer_battle mode: [{ name, image, submittedBy }]
    isRunning: false,
};

function resetGame() {
    if (game.timerInterval) clearInterval(game.timerInterval);
    game.mode = null;
    game.phase = 'splash';
    game.bracket = [];
    game.currentRound = 0;
    game.currentMatch = 0;
    game.votes = { left: 0, right: 0 };
    game.voters.clear();
    game.timer = ROUND_DURATION;
    game.timerInterval = null;
    game.submissions = [];
    game.isRunning = false;
}

function getCurrentMatchData() {
    if (!game.bracket[game.currentRound]) return null;
    return game.bracket[game.currentRound][game.currentMatch] || null;
}

function getSerializableBracket() {
    return game.bracket.map((round, ri) => ({
        name: getRoundName(ri, game.bracket.length),
        matches: round.map(m => ({
            left: m.left ? { name: m.left.name, anime: m.left.anime || '', image: m.left.image } : null,
            right: m.right ? { name: m.right.name, anime: m.right.anime || '', image: m.right.image } : null,
            winner: m.winner ? { name: m.winner.name, anime: m.winner.anime || '', image: m.winner.image } : null,
        })),
    }));
}

// ─── Start a match ───────────────────────────────────────────────────────────
function startMatch(io) {
    const match = getCurrentMatchData();
    if (!match) return;

    // Handle byes
    if (match.winner) {
        advanceWinner(io, match.winner);
        return;
    }

    game.phase = 'battling';
    game.votes = { left: 0, right: 0 };
    game.voters.clear();
    game.timer = ROUND_DURATION;

    const roundName = getRoundName(game.currentRound, game.bracket.length);
    console.log(`⚔️  [${roundName}] ${match.left.name} vs ${match.right.name}`);

    io.emit('battle_start', {
        left: match.left,
        right: match.right,
        roundIndex: game.currentRound,
        matchIndex: game.currentMatch,
        roundName,
        matchNumber: game.currentMatch + 1,
        totalMatches: game.bracket[game.currentRound].length,
        timer: ROUND_DURATION,
        bracket: getSerializableBracket(),
    });

    // Timer
    if (game.timerInterval) clearInterval(game.timerInterval);
    game.timerInterval = setInterval(() => {
        game.timer--;
        io.emit('timer_tick', { timer: game.timer });

        if (game.timer <= 0) {
            clearInterval(game.timerInterval);
            game.timerInterval = null;
            endMatch(io);
        }
    }, 1000);
}

function endMatch(io) {
    const match = getCurrentMatchData();
    if (!match) return;

    // Determine winner
    const winner = game.votes.left >= game.votes.right ? match.left : match.right;
    match.winner = winner;

    console.log(`   → Winner: ${winner.name} (${game.votes.left} vs ${game.votes.right})`);

    io.emit('battle_end', {
        votes: { ...game.votes },
        bracket: getSerializableBracket(),
    });

    setTimeout(() => advanceWinner(io, winner), 2000);
}

function advanceWinner(io, winner) {
    const nextRound = game.currentRound + 1;

    // Feed winner into next round bracket slot
    if (nextRound < game.bracket.length) {
        const nextMatchIndex = Math.floor(game.currentMatch / 2);
        const nextMatch = game.bracket[nextRound][nextMatchIndex];
        if (game.currentMatch % 2 === 0) {
            nextMatch.left = winner;
        } else {
            nextMatch.right = winner;
        }
    }

    // Move to next match in current round
    game.currentMatch++;

    if (game.currentMatch >= game.bracket[game.currentRound].length) {
        // Round complete → move to next round
        game.currentRound++;
        game.currentMatch = 0;

        if (game.currentRound >= game.bracket.length) {
            // Tournament over!
            game.phase = 'champion';
            game.isRunning = false;
            console.log(`\n🏆 CHAMPION: ${winner.name}!\n`);
            io.emit('tournament_champion', {
                champion: winner,
                bracket: getSerializableBracket(),
            });
            return;
        }

        // Show round transition
        const roundName = getRoundName(game.currentRound, game.bracket.length);
        console.log(`\n═══ ${roundName} ═══\n`);
        game.phase = 'round_transition';

        io.emit('round_transition', {
            roundName,
            roundIndex: game.currentRound,
            bracket: getSerializableBracket(),
        });

        setTimeout(() => {
            startMatch(io);
        }, TRANSITION_DELAY);
    } else {
        // Next match in same round
        setTimeout(() => {
            startMatch(io);
        }, 1000);
    }
}

// ─── Vote Processing ─────────────────────────────────────────────────────────
function processVote(userId, comment, io) {
    if (game.phase !== 'battling' || game.timer <= 0) return;
    if (game.voters.has(userId)) return;

    const msg = comment.trim();
    let side = null;

    if (msg.includes('1️⃣') || msg.includes('1⃣') || msg === '1') {
        side = 'left';
    } else if (msg.includes('2️⃣') || msg.includes('2⃣') || msg === '2') {
        side = 'right';
    }

    if (side) {
        game.voters.add(userId);
        game.votes[side]++;
        io.emit('vote_update', {
            votes: { ...game.votes },
            side,
            userId,
        });
    }
}

// ─── Express + Socket.IO Setup ───────────────────────────────────────────────
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' }, maxHttpBufferSize: 10 * 1024 * 1024 });

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// Serve submit page
app.get('/submit', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'submit.html'));
});

// API: Submit a waifu (image upload)
app.post('/api/submit-waifu', upload.single('image'), (req, res) => {
    if (game.phase !== 'submitting') {
        return res.status(400).json({ error: 'Not accepting submissions right now' });
    }
    if (game.submissions.length >= 16) {
        return res.status(400).json({ error: 'Maximum 16 waifus reached' });
    }
    if (!req.file) {
        return res.status(400).json({ error: 'Image is required' });
    }

    const name = (req.body.name || 'Unknown Waifu').trim().substring(0, 40);
    const anime = (req.body.anime || '').trim().substring(0, 60);
    const submittedBy = req.ip;

    // Check if this IP already submitted
    const existing = game.submissions.find(s => s.submittedBy === submittedBy);
    if (existing) {
        // Remove old file
        try { fs.unlinkSync(path.join(UPLOAD_DIR, path.basename(existing.image))); } catch(e) {}
        // Update submission
        existing.name = name;
        existing.anime = anime;
        existing.image = '/images/submissions/' + req.file.filename;
    } else {
        const waifu = {
            id: game.submissions.length + 1,
            name,
            anime,
            image: '/images/submissions/' + req.file.filename,
            submittedBy,
        };
        game.submissions.push(waifu);
    }

    console.log(`📥 Submission #${game.submissions.length}: "${name}" from ${submittedBy}`);

    // Broadcast to main screen
    io.emit('submission_update', {
        submissions: game.submissions.map(s => ({ name: s.name, anime: s.anime, image: s.image })),
        count: game.submissions.length,
    });

    res.json({
        success: true,
        count: game.submissions.length,
        message: `${name} has entered the battle!`,
    });
});

// API: Get submission status
app.get('/api/submission-status', (req, res) => {
    res.json({
        accepting: game.phase === 'submitting',
        count: game.submissions.length,
        max: 16,
    });
});

// ─── Socket.IO Events ───────────────────────────────────────────────────────
io.on('connection', (socket) => {
    console.log('🖥️  Client connected');

    // Send current state
    socket.emit('game_state', {
        phase: game.phase,
        mode: game.mode,
        bracket: getSerializableBracket(),
        currentRound: game.currentRound,
        currentMatch: game.currentMatch,
        votes: { ...game.votes },
        timer: game.timer,
        submissions: game.submissions.map(s => ({ name: s.name, anime: s.anime, image: s.image })),
    });

    // ── Host Controls ──
    socket.on('start_classic', (data) => {
        if (game.isRunning) return;
        console.log('\n🏁 CLASSIC TOURNAMENT');
        resetGame();
        game.mode = 'classic';
        game.isRunning = true;
        game.bracket = buildBracketFromWaifus(PRESET_WAIFUS);
        const roundName = getRoundName(0, game.bracket.length);
        console.log(`═══ ${roundName} ═══\n`);

        if (data && data.username) connectToTikTok(data.username);

        startMatch(io);
    });

    socket.on('start_viewer_battle', (data) => {
        if (game.isRunning) return;
        console.log('\n🎮 VIEWER BATTLE — Accepting submissions');
        resetGame();
        game.mode = 'viewer_battle';
        game.phase = 'submitting';
        game.isRunning = true;

        if (data && data.username) connectToTikTok(data.username);

        io.emit('submission_phase', {
            submissions: [],
            count: 0,
        });
    });

    socket.on('begin_battles', () => {
        if (game.phase !== 'submitting' || game.submissions.length < 2) return;

        // Pad to nearest power of 2 if needed, or just use what we have
        let waifus = [...game.submissions];

        // Pad with preset waifus if less than 16
        if (waifus.length < 16) {
            const needed = getNextPowerOf2(waifus.length) - waifus.length;
            const available = PRESET_WAIFUS.filter(p => !waifus.some(w => w.name.toLowerCase() === p.name.toLowerCase()));
            for (let i = 0; i < needed && i < available.length; i++) {
                waifus.push(available[i]);
            }
        }

        // Trim to 16 max
        waifus = waifus.slice(0, 16);

        // Shuffle for randomness (viewer submissions shouldn't be seeded)
        for (let i = waifus.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [waifus[i], waifus[j]] = [waifus[j], waifus[i]];
        }

        console.log(`\n🏁 VIEWER BATTLE STARTING with ${waifus.length} waifus!\n`);
        game.bracket = buildBracketFromWaifus(waifus);
        game.currentRound = 0;
        game.currentMatch = 0;
        const roundName = getRoundName(0, game.bracket.length);
        console.log(`═══ ${roundName} ═══\n`);

        startMatch(io);
    });

    // Manual vote (keyboard testing)
    socket.on('manual_vote', (data) => {
        if (!data.side) return;
        const fakeId = 'manual_' + Math.random().toString(36).substr(2, 9);
        processVote(fakeId, data.side === 'left' ? '1' : '2', io);
    });

    // Reset tournament
    socket.on('reset_tournament', () => {
        resetGame();
        io.emit('game_reset');
        console.log('🔄 Tournament reset');
    });

    socket.on('disconnect', () => {
        console.log('🖥️  Client disconnected');
    });
});

function getNextPowerOf2(n) {
    let p = 2;
    while (p < n) p *= 2;
    return Math.min(p, 16);
}

// ─── TikTok Live Connection ─────────────────────────────────────────────────
let activeTikTokConnection = null;

function connectToTikTok(username) {
    if (activeTikTokConnection) {
        activeTikTokConnection.disconnect();
        activeTikTokConnection = null;
    }
    
    if (!TikTokLiveConnection || !username) {
        console.log('📺 DEMO mode — use keyboard 1/2 in browser to vote');
        return;
    }
    console.log(`📺 Connecting to TikTok: @${username}...`);
    const connection = new TikTokLiveConnection(username);
    activeTikTokConnection = connection;

    connection.connect().then((state) => {
        console.log(`✅ Connected to TikTok room ${state.roomId}`);
    }).catch((err) => {
        console.error('❌ TikTok connect failed:', err.message);
        console.log('📺 Falling back to DEMO mode');
    });

    connection.on('chat', (data) => {
        processVote(data.uniqueId, data.comment, io);
    });

    connection.on('disconnected', () => {
        console.log('⚠️  TikTok disconnected. Reconnecting in 5s...');
        if (activeTikTokConnection === connection) {
            setTimeout(() => connectToTikTok(username), 5000);
        }
    });
}

// ─── Start Server ────────────────────────────────────────────────────────────
server.listen(PORT, () => {
    const nets = require('os').networkInterfaces();
    let localIP = 'localhost';
    for (const iface of Object.values(nets)) {
        for (const net of iface) {
            if (net.family === 'IPv4' && !net.internal) {
                localIP = net.address;
                break;
            }
        }
    }
    console.log(`
╔══════════════════════════════════════════════════╗
║       🔥 WAIFU BATTLE V2 SERVER 🔥               ║
║                                                  ║
║  Main:   http://localhost:${PORT}                   ║
║  Submit: http://${localIP}:${PORT}/submit       ║
║                                                  ║
║  Share the Submit link with your viewers!         ║
╚══════════════════════════════════════════════════╝
    `);
});
