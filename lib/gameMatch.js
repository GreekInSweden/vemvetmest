// Delad spellogik för server-sidan gissningskontroll. Exakt samma
// regler som tidigare fanns i klienten (play/[slug] och daily/[id]),
// bara flyttad hit så svaren aldrig behöver skickas till webbläsaren
// i förväg.

function normalize(s) {
  return s.toString().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function levenshtein(a, b) {
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[a.length][b.length];
}

function fuzzyThreshold(len) {
  if (len <= 4) return 0;
  if (len <= 8) return 1;
  return 2;
}

// ── Ord som inte är stavfel av varandra ─────────────────────────
// Riktiga ord som bara skiljer någon bokstav men betyder olika saker.
// Utan listan ger t.ex. "Irland" rätt på Island i ett spel där Irland
// inte finns med. Skrivs normaliserat (å/ä/ö → a/a/o, små bokstäver).
const INTE_STAVFEL = new Set([
  ['irland', 'island'],
  ['ireland', 'iceland'],
  ['gambia', 'zambia'],
  ['slovakien', 'slovenien'],
  ['deflation', 'inflation'],
  ['fyrhorning', 'femhorning'],
  ['sjuhorning', 'sexhorning'],
  ['beryllium', 'berkelium'],
  ['kalium', 'kalcium'],
  ['gallium', 'tallium'],
  ['rodium', 'radium'],
  ['cesium', 'cerium'],
  ['cerium', 'curium'],
  ['terbium', 'erbium'],
  ['nidorino', 'nidorina'],
].flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]));

function arStavfel(n, nt) {
  if (INTE_STAVFEL.has(`${n}|${nt}`)) return false;
  const dist = levenshtein(n, nt);
  return dist > 0 && dist <= Math.min(fuzzyThreshold(nt.length), fuzzyThreshold(n.length));
}

function resolveFuzzyTarget(n, items) {
  const seen = new Set();
  const candidates = [];
  for (const item of items) {
    const targets = [item.name, ...(item.aliases || [])];
    for (const t of targets) {
      const nt = normalize(t);
      if (seen.has(nt)) continue;
      seen.add(nt);
      if (arStavfel(n, nt)) candidates.push({ target: nt, dist: levenshtein(n, nt) });
    }
  }
  if (candidates.length === 0) return null;
  const minDist = Math.min(...candidates.map(c => c.dist));
  const closest = [...new Set(candidates.filter(c => c.dist === minDist).map(c => c.target))];
  return closest.length === 1 ? closest[0] : null;
}


// ── Böjningsformer ──────────────────────────────────────────────
// Godkänner automatiskt vanliga svenska pluralformer och bestämda former
// av ett svar (boll → bollar/bollen, kruka → krukor, cykel → cyklar,
// äpple → äpplen), så att man inte behöver lägga in dem som alias i varje
// lista. Bygger på det normaliserade ordet (å/ä/ö → a/a/o, bara a-z0-9).
// Används BARA när exakt träff (namn/alias) saknas, före stavningstoleransen.
const VOKALER = 'aeiouy';
const BOJNINGSANDELSER = ['ar', 'arna', 'or', 'orna', 'er', 'erna', 'n', 'na', 'en', 'et'];

function bojningsformer(bas) {
  const former = new Set();
  if (bas.length < 3) return former;
  const stammar = new Set([bas]);
  // kruka → krukor, pojke → pojkar: sista vokalen faller bort
  if (VOKALER.includes(bas[bas.length - 1]) && bas.length > 3) stammar.add(bas.slice(0, -1));
  // cykel → cyklar, nyckel → nycklar: e:et före sista konsonanten faller bort
  if (/(el|en|er)$/.test(bas) && bas.length > 4) stammar.add(bas.slice(0, -2) + bas[bas.length - 1]);
  for (const stam of stammar) {
    for (const andelse of BOJNINGSANDELSER) {
      const form = stam + andelse;
      if (form !== bas) former.add(form);
    }
  }
  return former;
}

// Hittar de items vars namn/alias har n som böjd form. Returnerar tom lista
// om träffen skulle vara tvetydig (olika grundord ger samma böjning).
function matchaBojning(n, items) {
  const traffar = [];
  const grundord = new Set();
  for (const item of items) {
    for (const t of [item.name, ...(item.aliases || [])]) {
      const bas = normalize(t);
      if (bojningsformer(bas).has(n)) {
        traffar.push(item);
        grundord.add(bas);
        break;
      }
    }
  }
  return grundord.size === 1 ? traffar : [];
}

// Kärnfunktionen: tar en rå gissning + alla items (med facit) + vilka
// ranks som redan gissats + spelläget, returnerar resultatet UTAN att
// någonsin läcka de items som fortfarande inte är gissade.
function checkGuess(rawGuess, items, guessedRanks, mode) {
  const guessedSet = new Set(guessedRanks);
  let n = normalize(rawGuess);
  let wasFuzzy = false;

  if (mode === 'strict_order') {
    const remaining = items.filter(item => !guessedSet.has(item.rank));
    if (remaining.length === 0) return { correct: false, done: true };
    const nextItem = remaining.reduce((a, b) => (a.rank < b.rank ? a : b));

    let isMatch = normalize(nextItem.name) === n || (nextItem.aliases || []).some(a => normalize(a) === n);
    if (!isMatch && matchaBojning(n, [nextItem]).length > 0) isMatch = true;
    if (!isMatch) {
      for (const t of [nextItem.name, ...(nextItem.aliases || [])]) {
        const nt = normalize(t);
        if (arStavfel(n, nt)) { isMatch = true; wasFuzzy = true; break; }
      }
    }

    if (!isMatch) return { correct: false };

    return {
      correct: true,
      matches: [{ rank: nextItem.rank, name: nextItem.name, value: nextItem.value }],
      wasFuzzy,
      remainingSameName: 0,
      allGuessed: guessedSet.size + 1 === items.length
    };
  }

  let matching = items.filter(item =>
    normalize(item.name) === n || (item.aliases || []).some(a => normalize(a) === n)
  );

  if (matching.length === 0) {
    matching = matchaBojning(n, items);
  }

  if (matching.length === 0) {
    const resolved = resolveFuzzyTarget(n, items);
    if (resolved) {
      n = resolved;
      wasFuzzy = true;
      matching = items.filter(item =>
        normalize(item.name) === n || (item.aliases || []).some(a => normalize(a) === n)
      );
    }
  }

  if (matching.length === 0) return { correct: false };

  const unguessedMatching = matching.filter(item => !guessedSet.has(item.rank));

  if (unguessedMatching.length === 0) {
    return { correct: false, alreadyGuessedName: matching[0].name };
  }

  let newMatches;
  let remainingSameName = 0;

  if (mode === 'multi_fill') {
    newMatches = unguessedMatching;
  } else {
    // Samma svar flera gånger i listan (t.ex. Trump som president två gånger):
    // ett rätt svar fyller i ALLA platser som heter exakt så, så man slipper
    // skriva samma sak flera gånger. Träffar via alias som delas av olika
    // svar fylls bara i om inget svar heter exakt så.
    const exactUnguessed = unguessedMatching.filter(item => normalize(item.name) === n);
    newMatches = exactUnguessed.length > 0 ? exactUnguessed : unguessedMatching;
  }

  return {
    correct: true,
    matches: newMatches.map(m => ({ rank: m.rank, name: m.name, value: m.value })),
    wasFuzzy,
    remainingSameName,
    allGuessed: guessedSet.size + newMatches.length === items.length
  };
}

export { checkGuess, normalize };
