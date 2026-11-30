// server.js
const express = require('express');
const fs = require('fs').promises;
const path = require('path');

const app = express();
const PORT = 8888;

app.use(express.json());

// Pages
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/scoreboard', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'scoreboard.html'));
});

app.get('/stats', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'stats.html'));
});

// Servir les fichiers statiques depuis public
app.use(express.static(path.join(__dirname, 'public')));

// Base de données en mémoire (à remplacer par une vraie DB en production)
let solves = []; // { day, team, teamNormalized, timestamp, points }

// Charger les challenges depuis le dossier
async function loadChallenges() {
  const challenges = [];
  const challengesDir = path.join(__dirname, 'challenges');

  try {
    await fs.access(challengesDir);
  } catch {
    console.log('📁 Création du dossier challenges/');
    await fs.mkdir(challengesDir, { recursive: true });
    return challenges;
  }

  try {
    const days = await fs.readdir(challengesDir);

    for (const dayFolder of days.sort()) {
      const dayPath = path.join(challengesDir, dayFolder);
      const stat = await fs.stat(dayPath);

      if (!stat.isDirectory()) continue;

      const readmePath = path.join(dayPath, 'README.md');
      const configPath = path.join(dayPath, 'config.json');

      try {
        const readme = await fs.readFile(readmePath, 'utf-8');
        const config = JSON.parse(await fs.readFile(configPath, 'utf-8'));

        // Lister les fichiers (sauf README et config)
        const allFiles = await fs.readdir(dayPath);
        const files = allFiles.filter(f =>
          f !== 'README.md' && f !== 'config.json' && !f.startsWith('.')
        );

        // Convertir le nom du dossier en numéro (01 -> 1, 1 -> 1)
        const dayNumber = parseInt(dayFolder);

        challenges.push({
          day: dayNumber,
          title: config.title,
          description: readme,
          flag: config.flag,
          files: files,
          path: dayPath
        });

        console.log(`✅ Challenge ${dayNumber} chargé: ${config.title}`);
      } catch (err) {
        console.error(`❌ Erreur chargement jour ${dayFolder}:`, err.message);
      }
    }
  } catch (err) {
    console.error('❌ Erreur chargement challenges:', err);
  }

  return challenges.sort((a, b) => a.day - b.day);
}

// Mode test : CTF_TEST=1 déverrouille tous les challenges, quelle que soit la date
const TEST_MODE = process.env.CTF_TEST === '1';

// Vérifier si un jour est déverrouillé (chaque jour de décembre à 10h)
function isDayUnlocked(day) {
  if (TEST_MODE) return true;

  const now = new Date();
  // Décembre = mois 11 en JavaScript (0-indexé)
  const unlockDate = new Date(now.getFullYear(), 11, day, 10, 0, 0);
  return now >= unlockDate;
}

// Normaliser le nom d'équipe (enlever espaces superflus et uniformiser la casse)
function normalizeTeamName(name) {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

// Calculer les points pour une équipe
function calculatePoints(day) {
  // Compter combien d'équipes ont déjà résolu ce challenge
  const daySolves = solves.filter(s => s.day === day);
  const position = daySolves.length + 1; // +1 car on compte la position avant d'ajouter

  return Math.max(100 - (position - 1), 1);
}

// Routes API
app.get('/api/challenges', async (req, res) => {
  const challenges = await loadChallenges();

  const publicChallenges = challenges.map(c => {
    const unlocked = isDayUnlocked(c.day);
    const teamSolves = solves.filter(s => s.day === c.day);

    return {
      day: c.day,
      title: unlocked ? c.title : '???',
      unlocked,
      solved: teamSolves.length > 0,
      solveCount: teamSolves.length
    };
  });

  res.json(publicChallenges);
});

app.get('/api/challenge/:day', async (req, res) => {
  const day = parseInt(req.params.day);

  if (!isDayUnlocked(day)) {
    const unlockDate = new Date(new Date().getFullYear(), 11, day, 10, 0, 0);
    return res.json({
      locked: true,
      opensAt: unlockDate.toISOString()
    });
  }

  const challenges = await loadChallenges();
  const challenge = challenges.find(c => c.day === day);

  if (!challenge) {
    console.log(`❌ Challenge ${day} non trouvé. Challenges disponibles:`, challenges.map(c => c.day));
    return res.status(404).json({ error: 'Challenge non trouvé' });
  }

  console.log(`✅ Challenge ${day} envoyé au client`);

  res.json({
    day: challenge.day,
    title: challenge.title,
    description: challenge.description,
    files: challenge.files,
    locked: false
  });
});

app.get('/api/file/:day/:filename', async (req, res) => {
  const day = parseInt(req.params.day);
  const filename = req.params.filename;

  if (!isDayUnlocked(day)) {
    return res.status(403).json({ error: 'Challenge non déverrouillé' });
  }

  // Sécurité : empêcher les traversées de dossier
  if (filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
    return res.status(403).json({ error: 'Nom de fichier invalide' });
  }

  const dayFolder = day.toString().padStart(2, '0');
  const filePath = path.join(__dirname, 'challenges', dayFolder, filename);

  try {
    await fs.access(filePath);
    res.download(filePath);
  } catch (err) {
    res.status(404).json({ error: 'Fichier non trouvé' });
  }
});

app.post('/api/submit', async (req, res) => {
  const { day, team, flag } = req.body;

  if (!team || !flag) {
    return res.status(400).json({ error: 'Données manquantes' });
  }

  // Normaliser le nom d'équipe
  const normalizedTeam = normalizeTeamName(team);

  if (!normalizedTeam) {
    return res.status(400).json({ error: 'Nom d\'équipe invalide' });
  }

  if (!isDayUnlocked(day)) {
    return res.status(403).json({ error: 'Challenge non déverrouillé' });
  }

  const challenges = await loadChallenges();
  const challenge = challenges.find(c => c.day === day);

  if (!challenge) {
    return res.status(404).json({ error: 'Challenge non trouvé' });
  }

  // Vérifier si l'équipe a déjà résolu ce challenge
  const alreadySolved = solves.find(s => s.day === day && s.teamNormalized === normalizedTeam);
  if (alreadySolved) {
    return res.json({
      success: false,
      message: 'Challenge déjà résolu par votre équipe'
    });
  }

  // Vérifier le flag
  if (flag.trim() !== challenge.flag.trim()) {
    return res.json({ success: false });
  }

  // Calculer les points AVANT d'ajouter le solve
  const points = calculatePoints(day);

  // Enregistrer le solve
  const timestamp = new Date().toISOString();

  solves.push({
    day,
    team: team.trim(), // Nom original pour l'affichage
    teamNormalized: normalizedTeam, // Nom normalisé pour la comparaison
    timestamp,
    points
  });

  // Sauvegarder dans un fichier
  try {
    await fs.writeFile(
      path.join(__dirname, 'solves.json'),
      JSON.stringify(solves, null, 2)
    );
  } catch (err) {
    console.error('Erreur sauvegarde solves:', err);
  }

  console.log(`🎉 ${team.trim()} a résolu le jour ${day} (+${points} points)`);

  res.json({ success: true, points });
});

app.get('/api/leaderboard', (req, res) => {
  // Calculer le score total par équipe (en utilisant le nom normalisé)
  const teamScores = {};

  solves.forEach(solve => {
    const normalized = solve.teamNormalized || normalizeTeamName(solve.team);

    if (!teamScores[normalized]) {
      teamScores[normalized] = {
        name: solve.team, // Utiliser le nom original du premier solve
        score: 0,
        solves: 0
      };
    }
    teamScores[normalized].score += solve.points;
    teamScores[normalized].solves += 1;
  });

  const leaderboard = Object.values(teamScores)
    .sort((a, b) => b.score - a.score || b.solves - a.solves);

  res.json(leaderboard);
});

// Liste brute des solves (utilisée par /scoreboard et /stats)
app.get('/api/solves', (req, res) => {
  res.json(solves.map(s => ({
    day: s.day,
    team: s.team,
    teamNormalized: s.teamNormalized || normalizeTeamName(s.team),
    timestamp: s.timestamp,
    points: s.points
  })));
});

// Charger les solves existants au démarrage
(async () => {
  try {
    const data = await fs.readFile(path.join(__dirname, 'solves.json'), 'utf-8');
    solves = JSON.parse(data);
    console.log(`📊 ${solves.length} solves chargés`);
  } catch (err) {
    console.log('📊 Aucun solve existant, démarrage à zéro');
  }

  const challenges = await loadChallenges();
  console.log(`🎄 ${challenges.length} challenges chargés`);

  app.listen(PORT, "127.0.0.1", () => {
    console.log(`\n🎄 CTF de l'Avent démarré sur http://localhost:${PORT}`);
    console.log(`📅 Date actuelle: ${new Date().toLocaleString('fr-FR')}`);
    if (TEST_MODE) {
      console.log('🧪 MODE TEST actif (CTF_TEST=1) : tous les challenges sont déverrouillés');
    }
  });
})();
