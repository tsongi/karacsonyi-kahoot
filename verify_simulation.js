'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = __dirname;
const QUESTIONS_PATH = path.join(ROOT, 'data', 'questions.json');
const CSV_PATH = path.join(ROOT, 'exports', 'kahoot_import.csv');
const XLSX_PATH = path.join(ROOT, 'exports', 'kahoot_import.xlsx');

const { generateQrSvg, encodeQrMatrix } = require('./lib/qr.js');
const { GameEngine } = require('./lib/engine.js');

const PLAYER_NAMES = [
  'Anya', 'Apa', 'Anna', 'Peti', 'Bence', 'Eszter',
  'Dóra', 'Gábor', 'Kata', 'Laci', 'Zsuzsi'
];

function banner(msg) {
  console.log(`\n=== ${msg} ===`);
}

function validateQuestions() {
  banner('1. Validating data/questions.json');
  assert(fs.existsSync(QUESTIONS_PATH), 'data/questions.json must exist');
  const raw = fs.readFileSync(QUESTIONS_PATH, 'utf8');
  const data = JSON.parse(raw);

  assert(Array.isArray(data.questions), 'questions must be an array');
  assert(data.questions.length >= 33, `expected >= 33 questions, got ${data.questions.length}`);

  const seenQuestions = new Set();
  const correctCounts = [0, 0, 0, 0];
  const acts = {};
  let maxQLen = 0;
  let maxOptLen = 0;

  for (const [idx, q] of data.questions.entries()) {
    assert(typeof q.question === 'string' && q.question.trim().length > 0, `Q#${idx + 1} missing question text`);
    const norm = q.question.trim().toLowerCase();
    assert(!seenQuestions.has(norm), `Duplicate question text at Q#${idx + 1}: ${q.question}`);
    seenQuestions.add(norm);

    maxQLen = Math.max(maxQLen, q.question.length);
    assert(Array.isArray(q.options) && q.options.length === 4, `Q#${idx + 1} must have exactly 4 options`);
    for (const opt of q.options) {
      assert(typeof opt === 'string' && opt.trim().length > 0, `Q#${idx + 1} has empty option`);
      maxOptLen = Math.max(maxOptLen, opt.length);
    }

    assert(Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex <= 3,
      `Q#${idx + 1} invalid correctIndex: ${q.correctIndex}`);
    correctCounts[q.correctIndex] += 1;

    assert(typeof q.timeLimit === 'number' && q.timeLimit > 0, `Q#${idx + 1} invalid timeLimit: ${q.timeLimit}`);
    assert(typeof q.funFact === 'string' && q.funFact.trim().length > 0, `Q#${idx + 1} missing funFact`);

    acts[q.act] = (acts[q.act] || 0) + 1;
  }

  assert(Array.isArray(data.bonusAwards), 'bonusAwards must be an array');
  assert(data.bonusAwards.length >= 11, `expected >= 11 bonusAwards, got ${data.bonusAwards.length}`);
  for (const [idx, a] of data.bonusAwards.entries()) {
    assert(a.id && a.title && a.emoji && a.description, `bonusAwards[${idx}] missing required fields`);
  }

  console.log(`OK: ${data.questions.length} distinct questions, ${data.bonusAwards.length} bonusAwards`);
  console.log(`    Acts: ${JSON.stringify(acts)}, correctIndex dist: ${JSON.stringify(correctCounts)}`);
  console.log(`    Max lengths: question=${maxQLen} chars, option=${maxOptLen} chars`);
  return data;
}

function validateExports(expectedQuestionCount) {
  banner('2. Validating exports/kahoot_import.csv & .xlsx');
  assert(fs.existsSync(CSV_PATH), 'CSV export must exist');
  const csvBuf = fs.readFileSync(CSV_PATH);
  assert(csvBuf.length > 0, 'CSV export must be non-empty');
  const hasBom = csvBuf[0] === 0xef && csvBuf[1] === 0xbb && csvBuf[2] === 0xbf;
  const csvText = csvBuf.toString('utf8');
  const csvLines = csvText.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  assert(csvLines.length === expectedQuestionCount + 1,
    `CSV expected ${expectedQuestionCount + 1} lines (header + questions), got ${csvLines.length}`);
  console.log(`OK CSV: ${csvBuf.length} bytes, BOM=${hasBom}, rows=${csvLines.length}`);

  assert(fs.existsSync(XLSX_PATH), 'XLSX export must exist');
  const xlsxBuf = fs.readFileSync(XLSX_PATH);
  assert(xlsxBuf.length > 0, 'XLSX export must be non-empty');
  assert(xlsxBuf[0] === 0x50 && xlsxBuf[1] === 0x4b, 'XLSX must start with ZIP signature PK');

  const pyCheck = execFileSync('python3', [
    '-c',
    `
import sys, zipfile, xml.etree.ElementTree as ET
path = sys.argv[1]
with zipfile.ZipFile(path, 'r') as z:
    bad = z.testzip()
    assert bad is None, f"Corrupt zip member: {bad}"
    names = set(z.namelist())
    required = {'[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml'}
    missing = required - names
    assert not missing, f"Missing OpenXML entries: {missing}"
    for xml_name in names:
        if xml_name.endswith('.xml') or xml_name.endswith('.rels'):
            ET.fromstring(z.read(xml_name))
    sheet = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))
    ns = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
    rows = sheet.findall('.//m:sheetData/m:row', ns)
    print(f"files={len(names)} rows={len(rows)}")
`,
    XLSX_PATH
  ], { encoding: 'utf8' }).trim();
  const rowMatch = pyCheck.match(/rows=(\d+)/);
  assert(rowMatch && Number(rowMatch[1]) === expectedQuestionCount + 1,
    `XLSX expected ${expectedQuestionCount + 1} rows, got ${pyCheck}`);
  console.log(`OK XLSX: ${xlsxBuf.length} bytes, valid OpenXML (${pyCheck})`);
}

function validateQr() {
  banner('3. Validating lib/qr.js');
  const urls = [
    'http://192.168.1.42:3456/play?pin=4829',
    'http://10.0.0.15:3456/play?pin=1234',
    'http://192.168.100.200:3456/play?pin=9999'
  ];
  for (const url of urls) {
    const matrix = encodeQrMatrix(url);
    const svg = generateQrSvg(url);
    assert(typeof svg === 'string' && svg.startsWith('<svg') && svg.endsWith('</svg>'),
      `Invalid SVG wrapper for ${url}`);
    assert(svg.includes('<path') || svg.includes('<rect'),
      `SVG missing module elements for ${url}`);
    assert(svg.includes('viewBox='), `SVG missing viewBox for ${url}`);
    console.log(`OK QR: ${url} -> ${matrix.size}x${matrix.size} matrix, ${svg.length} bytes SVG`);
  }
}

function setupEngine() {
  const engine = new GameEngine({
    questionsPath: QUESTIONS_PATH,
    pin: '4829'
  });
  assert.strictEqual(engine._usedFallback, false, 'Engine must load real data/questions.json, not fallback');
  assert.strictEqual(engine.allQuestions.length >= 33, true, 'Engine must load >= 33 questions');
  const addRes = engine.addPlayers(PLAYER_NAMES);
  assert(addRes.ok && engine.players.length === 11, 'Should have 11 players');
  const cfgRes = engine.updateConfig({
    targetPlayers: 11,
    prizesPerPlayer: 3,
    questionCount: 33,
    prizeMode: 'smart'
  });
  assert(cfgRes.ok, 'updateConfig should succeed in LOBBY');
  const startRes = engine.startGame();
  assert(startRes.ok, 'startGame should succeed');
  return engine;
}

function wrongChoice(correctIndex) {
  return (correctIndex + 1 + Math.floor(Math.random() * 3)) % 4;
}

function assertNoLeakageDuringQuestion(engine) {
  const hostState = engine.getHostState();
  assert.strictEqual(hostState.phase, 'QUESTION');
  assert.strictEqual(hostState.question.correctIndex, undefined, 'hostState must not expose correctIndex during QUESTION');
  assert.strictEqual(hostState.question.funFact, undefined, 'hostState must not expose funFact during QUESTION');
  for (const hp of hostState.players) {
    assert.strictEqual(hp.token, undefined, 'hostState must not leak player tokens');
  }

  const samplePlayer = engine.players[0];
  const ps = engine.getPlayerState(samplePlayer.id);
  assert.strictEqual(ps.phase, 'QUESTION');
  assert.strictEqual(ps.question.correctIndex, undefined, 'playerState MUST NOT leak correctIndex during QUESTION');
  assert.strictEqual(ps.question.funFact, undefined, 'playerState MUST NOT leak funFact during QUESTION');
  assert.strictEqual(ps.question.roundPrize, undefined, 'playerState MUST NOT leak roundPrize during QUESTION');
  assert.strictEqual(ps.me.token, undefined, 'playerState.me must not leak token');
  for (const p of ps.players) {
    assert.strictEqual(p.token, undefined, 'playerState.players must not leak tokens');
  }
}

function assertPodiumBalanced(engine, scenarioLabel) {
  assert.strictEqual(engine.phase, 'PODIUM', `${scenarioLabel}: expected PODIUM, got ${engine.phase}`);
  const hostState = engine.getHostState();
  assert.strictEqual(hostState.players.length, 11, `${scenarioLabel}: expected 11 players`);
  let total = 0;
  for (const p of hostState.players) {
    assert.strictEqual(p.prizes, 3, `${scenarioLabel}: ${p.name} has ${p.prizes} prizes (expected 3)`);
    total += p.prizes;
  }
  assert.strictEqual(total, 33, `${scenarioLabel}: total prizes ${total} !== 33`);
  assert.strictEqual(hostState.prizeStats.awardedPrizes, 33);
  assert.strictEqual(hostState.prizeStats.remainingPrizes, 0);
  assert.strictEqual(hostState.prizeStats.allComplete, true);
  assert.strictEqual(hostState.prizeStats.playersAtGoal, 11);
}

function runScenario(label, { stopAfterQuestion = 33, answerFn, reassignRounds = [] }) {
  const engine = setupEngine();
  try {
    let reasonCounts = {};
    let reassignCount = 0;
    let ceremonySteps = 0;

    for (let qNum = 1; qNum <= stopAfterQuestion; qNum++) {
      assert.strictEqual(engine.phase, 'QUESTION', `${label}: Q${qNum} expected QUESTION, got ${engine.phase}`);
      if (qNum === 1 || qNum === 15) {
        assertNoLeakageDuringQuestion(engine);
      }

      const q = engine._currentQuestion();
      for (let i = 0; i < engine.players.length; i++) {
        const p = engine.players[i];
        const ans = answerFn(i, p, q, qNum);
        if (ans !== null) {
          const res = engine.submitManualAnswer(p.id, ans.choiceIndex, ans.responseMs);
          assert(res.ok, `${label}: answer failed for ${p.name}: ${res.error}`);
        }
      }

      const rev = engine.reveal();
      assert(rev.ok, `${label}: reveal failed at Q${qNum}`);
      if (rev.roundPrize) {
        reasonCounts[rev.roundPrize.reason] = (reasonCounts[rev.roundPrize.reason] || 0) + 1;
      }

      if (reassignRounds.includes(qNum) && rev.roundPrize) {
        const r1 = engine.reassignPrize(null); // random eligible other player
        assert(r1.ok, `${label}: random reassign failed at Q${qNum}: ${r1.error}`);
        reassignCount += 1;

        const target = engine.players.find(
          p => p.id !== r1.roundPrize.winnerId && p.prizes < 3
        );
        if (target) {
          const r2 = engine.reassignPrize(target.id);
          assert(r2.ok, `${label}: targeted reassign failed at Q${qNum}: ${r2.error}`);
          assert.strictEqual(r2.roundPrize.winnerId, target.id);
          reassignCount += 1;
        }
      }

      if (stopAfterQuestion < 33 && qNum === stopAfterQuestion) {
        const fe = engine.finishEarly();
        assert(fe.ok, `${label}: finishEarly failed at Q${qNum}`);
        break;
      }

      const toLb = engine.next();
      assert(toLb.ok && engine.phase === 'LEADERBOARD', `${label}: expected LEADERBOARD at Q${qNum}`);

      const toNext = engine.next();
      assert(toNext.ok, `${label}: next() from LEADERBOARD failed at Q${qNum}`);
    }

    // Step through CEREMONY if active
    let guard = 0;
    while (engine.phase === 'CEREMONY') {
      ceremonySteps += 1;
      guard += 1;
      assert(guard <= 50, `${label}: CEREMONY did not terminate`);
      const nextRes = engine.next();
      assert(nextRes.ok, `${label}: ceremony next() failed`);
    }

    assertPodiumBalanced(engine, label);
    const geniusSummary = engine.players.map(p => `${p.name}:${p.score}/${p.prizes}`).slice(0, 3).join(', ');
    console.log(
      `PASS ${label} | total=33/33 (11x3) | reasons=${JSON.stringify(reasonCounts)}` +
      `${reassignCount ? ` | reassigns=${reassignCount}` : ''}` +
      `${ceremonySteps ? ` | ceremonySteps=${ceremonySteps}` : ''}` +
      ` | sample=[${geniusSummary}]`
    );
  } finally {
    engine.destroy();
  }
}

function testJoinAndReconnect() {
  banner('5. Testing manual-slot claiming & token reconnect');
  const engine = new GameEngine({ questionsPath: QUESTIONS_PATH, pin: '7777' });
  try {
    engine.addPlayers(['Anya', 'Apa']);
    const wrongPin = engine.joinPlayer({ name: 'Bence', avatar: '🦌', pin: '0000' });
    assert.strictEqual(wrongPin.ok, false, 'Wrong PIN must be rejected');

    const claimed = engine.joinPlayer({ name: 'anya', avatar: '⭐', pin: '7777' });
    assert(claimed.ok && claimed.claimed === true, 'Case-insensitive manual slot claim should succeed');
    assert.strictEqual(engine.players.length, 2, 'Claiming must not duplicate player');

    const reconnected = engine.joinPlayer({ token: claimed.token });
    assert(reconnected.ok && reconnected.reconnected === true && reconnected.playerId === claimed.playerId,
      'Token reconnect should restore player session');

    const duplicate = engine.joinPlayer({ name: 'Anya', avatar: '🎄', pin: '7777' });
    assert.strictEqual(duplicate.ok, false, 'Joining already-connected player name must fail');

    console.log('OK: wrong PIN rejected, manual slot claimed, token reconnect restored, duplicate blocked');
  } finally {
    engine.destroy();
  }
}

function main() {
  const data = validateQuestions();
  validateExports(data.questions.length);
  validateQr();

  banner('4. Running 5 Monte Carlo full-game simulations (11 players, 3 prizes/player, 33 questions)');

  // Scenario A: 1 genius (100% right, super fast), 8 mixed players, 2 players who answer 0% right
  runScenario('Scenario A (1 genius, 8 mixed, 2 x 0%)', {
    answerFn: (idx, _p, q) => {
      if (idx === 0) return { choiceIndex: q.correctIndex, responseMs: 350 };
      if (idx >= 9) return { choiceIndex: wrongChoice(q.correctIndex), responseMs: 4000 };
      const right = Math.random() < 0.55;
      return {
        choiceIndex: right ? q.correctIndex : wrongChoice(q.correctIndex),
        responseMs: 1200 + Math.floor(Math.random() * 10000)
      };
    }
  });

  // Scenario B: All 11 players answer randomly
  runScenario('Scenario B (all 11 random)', {
    answerFn: () => ({
      choiceIndex: Math.floor(Math.random() * 4),
      responseMs: 800 + Math.floor(Math.random() * 15000)
    })
  });

  // Scenario C: Nobody answers any question right (100% lucky draw)
  runScenario('Scenario C (0% right, 100% lucky draw)', {
    answerFn: (_idx, _p, q) => ({
      choiceIndex: wrongChoice(q.correctIndex),
      responseMs: 1500 + Math.floor(Math.random() * 8000)
    })
  });

  // Scenario D: Early finish at Question 18 followed by CEREMONY steps until PODIUM
  runScenario('Scenario D (finishEarly at Q18 + CEREMONY)', {
    stopAfterQuestion: 18,
    answerFn: (idx, _p, q) => ({
      choiceIndex: idx % 2 === 0 ? q.correctIndex : wrongChoice(q.correctIndex),
      responseMs: 1000 + Math.floor(Math.random() * 10000)
    })
  });

  // Scenario E: Host calls reassignPrize() several times mid-game in smart mode
  runScenario('Scenario E (host reassignPrize() mid-game)', {
    reassignRounds: [3, 12, 19, 25, 30],
    answerFn: (idx, _p, q) => ({
      choiceIndex: idx < 5 ? q.correctIndex : wrongChoice(q.correctIndex),
      responseMs: 900 + idx * 500
    })
  });

  testJoinAndReconnect();

  console.log('\nALL CHECKS PASSED!');
}

main();
