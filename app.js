/* ============================================================
   英単語フラッシュカード - アプリ本体
   ライトナー方式（5つの箱）による間隔反復学習
   ============================================================ */

'use strict';

// ============================================================
// 定数 - ここを変えれば動作が変わる
// ============================================================

/** 各箱の復習間隔（日数）。インデックス = 箱番号 */
const INTERVAL_DAYS = [0, 1, 2, 4, 9, 21];

/** localStorage のキー名 */
const KEY_PROGRESS = 'wisdom_flashcards_progress_v1';
const KEY_SETTINGS = 'wisdom_flashcards_settings_v1';
const KEY_INTRO    = 'wisdom_flashcards_intro_v1';
const KEY_USER_WORDS = 'wisdom_flashcards_user_words_v1';
const KEY_REMOVED = 'wisdom_flashcards_removed_v1';
const KEY_LAST_AUTO_IMPORT = 'wisdom_flashcards_last_auto_import_v1';
const KEY_DEDUPE_DONE = 'wisdom_flashcards_dedupe_v1';

/** 文型クイズから取りこんだ単語のID開始番号。CSVの行番号と重ならないよう大きく離す */
const USER_ID_BASE = 1000000;

/** 文型クイズがコピーする文字列の先頭の目印（クイズ側と同じ値） */
const WORDS_HEADER = 'BUNKEI-QUIZ-WORDS';

/** CSVファイルのパス */
const CSV_PATH = 'data/words.csv';

/** 英米文学の例文（見出し語 → {en, form, ja, work, author}） */
const EXAMPLES_PATH = 'data/examples.json';

/** 文法・イディオムのカード（茅ヶ崎方式と Forest の項目をもとに書いたもの） */
const DECK_PATH = 'data/grammar.json';

/** ホームで切り替えるデッキ。'単語' は従来の英和・和英カード */
const DECKS = ['単語', '文法', 'イディオム'];

/** セッション中の最大消化枚数（無限ループ防止） */
const MAX_SESSION_CARDS = 80;

/** 削除メニューの検索結果に出す最大件数。5000語以上を一度に並べると重いため */
const MAX_REMOVE_RESULTS = 30;

// ============================================================
// グローバル変数
// ============================================================

/** 全単語データ（CSVから読み込む） */
let allWords = [];

/** 設定 */
let settings = {
  sessionSize: 20,
  newPerDay: 10,
  direction: '英和',  // '英和' / '和英' / '両方'
  deck: '単語',       // DECKS のどれか
};

/** localStorage から読んだ進捗データ { cardId: {box, due, correct, wrong, last} } */
let progress = {};

/** 文型クイズから取りこんだ単語 [{headword, meaning, example, translation, source, regDate}] */
let userWords = [];

/** 覚えて削除したカードのID。元データは消さず、出題から外すだけにして「戻す」を可能にする */
let removedIds = new Set();

/** 英米文学の例文。読めなかったときは空のまま（例文なしで学習できる） */
let literaryExamples = {};

/** 本日の新規導入カウント { 'YYYY-MM-DD': 数 } */
let introCount = {};

/** 現在のセッションのキュー（cardId の配列） */
let sessionQueue = [];

/** セッション中に処理したカード総数 */
let sessionProcessed = 0;

/** セッション結果の集計 */
let sessionStats = {
  correct: 0,
  wrong: 0,
  newCards: 0,
  reviewCards: 0,
};

/** 現在表示中のカードID */
let currentCardId = null;

/** カードが表を表示しているか（false = 裏が出ている） */
let isFront = true;

// ============================================================
// 日付ユーティリティ
// ============================================================

/** 今日の日付を 'YYYY-MM-DD' 形式で返す（ローカルタイム） */
function getToday() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** today から n 日後の日付を 'YYYY-MM-DD' で返す */
function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// ============================================================
// localStorage 読み書き（try/catch で壊れたデータから保護）
// ============================================================

function loadProgress() {
  try {
    const raw = localStorage.getItem(KEY_PROGRESS);
    progress = raw ? JSON.parse(raw) : {};
  } catch {
    progress = {};
  }
}

function saveProgress() {
  try {
    localStorage.setItem(KEY_PROGRESS, JSON.stringify(progress));
  } catch (e) {
    console.error('進捗の保存に失敗しました', e);
  }
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY_SETTINGS);
    if (raw) {
      settings = { ...settings, ...JSON.parse(raw) };
    }
  } catch {
    /* 初期値のまま */
  }
}

function saveSettings() {
  try {
    localStorage.setItem(KEY_SETTINGS, JSON.stringify(settings));
  } catch (e) {
    console.error('設定の保存に失敗しました', e);
  }
}

function loadIntroCount() {
  try {
    const raw = localStorage.getItem(KEY_INTRO);
    introCount = raw ? JSON.parse(raw) : {};
  } catch {
    introCount = {};
  }
}

function saveIntroCount() {
  try {
    localStorage.setItem(KEY_INTRO, JSON.stringify(introCount));
  } catch (e) {
    console.error('新規導入カウントの保存に失敗しました', e);
  }
}

function loadUserWords() {
  try {
    const raw = localStorage.getItem(KEY_USER_WORDS);
    const list = raw ? JSON.parse(raw) : [];
    userWords = Array.isArray(list) ? list : [];
  } catch {
    userWords = [];
  }
}

function saveUserWords() {
  try {
    localStorage.setItem(KEY_USER_WORDS, JSON.stringify(userWords));
    return true;
  } catch (e) {
    console.error('取りこんだ単語の保存に失敗しました', e);
    return false;
  }
}

function loadRemoved() {
  try {
    const raw = localStorage.getItem(KEY_REMOVED);
    removedIds = new Set(raw ? JSON.parse(raw) : []);
  } catch {
    removedIds = new Set();
  }
}

function saveRemoved() {
  try {
    localStorage.setItem(KEY_REMOVED, JSON.stringify([...removedIds]));
  } catch (e) {
    console.error('削除リストの保存に失敗しました', e);
  }
}

/** 取りこんだ単語をカードの形にする。並び順を変えないので ID（＝進捗の紐づけ）は変わらない */
function toUserCards() {
  return userWords.map((u, i) => ({
    id: USER_ID_BASE + i,
    headword: u.headword,
    meaning: u.meaning || '',
    dict: '英和',
    regDate: u.regDate,
    example: u.example || '',
    translation: u.translation || '',
    source: u.source || '',
    isUser: true,
  }));
}

// ============================================================
// CSV 読み込み（PapaParse 使用）
// ============================================================

function loadCSV() {
  return new Promise((resolve, reject) => {
    Papa.parse(CSV_PATH, {
      download: true,
      header: true,           // 1行目をヘッダとして扱う
      skipEmptyLines: true,   // 空行をスキップ
      complete: (results) => {
        let skipped = 0;
        const words = [];

        results.data.forEach((row, index) => {
          const headword = (row['見出し語'] || '').trim();
          const meaning  = (row['意味']     || '').trim();
          const dict     = (row['辞書']     || '').trim();
          const regDate  = (row['登録日']   || '').trim();

          // 意味が空欄の行はスキップ（仕様 §1.3）
          if (!meaning) {
            skipped++;
            return;
          }

          words.push({
            id: index,        // CSV データ行のインデックス（0始まり）が一意ID
            headword,
            meaning,
            dict,
            regDate,
          });
        });

        console.log(`✅ ${words.length} 語読み込み（${skipped} 行スキップ）`);
        resolve(words);
      },
      error: (err) => {
        console.error('CSV読み込みエラー:', err);
        reject(err);
      }
    });
  });
}

/** 例文は補助なので、読み込みに失敗してもアプリは止めない */
async function loadExamples() {
  try {
    const res = await fetch(EXAMPLES_PATH);
    if (res.ok) literaryExamples = await res.json();
  } catch (e) {
    console.warn('例文の読み込みに失敗しました', e);
  }
}

/** 文法・イディオムのカード。ID は JSON に固定で持たせ、進捗の紐づけがずれないようにする */
async function loadDeckCards() {
  try {
    const res = await fetch(DECK_PATH);
    if (!res.ok) return [];
    const list = await res.json();
    return list.map(c => ({
      id: c.id,
      headword: c.front,
      meaning: c.back,
      dict: c.deck,
      deck: c.deck,
      note: c.note || '',
      example: c.ex || '',
      translation: c.ja || '',
      source: c.src || '',
      regDate: '',
    }));
  } catch (e) {
    console.warn('文法・イディオムの読み込みに失敗しました', e);
    return [];
  }
}

// ============================================================
// 進捗の集計
// ============================================================

/** 現在の設定で出題対象となる単語のみ絞り込む */
function getTargetWords() {
  return getDeckWords().filter(w => !removedIds.has(w.id));
}

/** 削除済みも含めた、いまのデッキ・出題方向のカード */
function getDeckWords() {
  if (settings.deck !== '単語') return allWords.filter(w => w.deck === settings.deck);
  if (settings.direction === '両方') return allWords.filter(w => !w.deck);
  return allWords.filter(w => w.dict === settings.direction);
}

/** 新規導入の日次上限はデッキごとに数える。単語は従来のキーのままにして過去の記録を活かす */
function introKey(today) {
  return settings.deck === '単語' ? today : `${today}:${settings.deck}`;
}

/** 数え方の単位。単語以外は文やフレーズなので「枚」にする */
function cardUnit() {
  return settings.deck === '単語' ? '語' : '枚';
}

/** マスター/学習中/未学習の語数を返す */
function countStats() {
  const targets = getTargetWords();
  let mastered = 0, learning = 0, newCards = 0;

  for (const w of targets) {
    const p = progress[w.id];
    if (!p) {
      newCards++;
    } else if (p.box >= 5) {
      // box=5 で正解済みならマスター（due が未来ならマスター扱い）
      mastered++;
    } else {
      learning++;
    }
  }
  return { mastered, learning, newCards, total: targets.length };
}

/** 今日に復習期限が来たカード数を返す */
function countDueToday() {
  const today = getToday();
  const targets = getTargetWords();
  return targets.filter(w => {
    const p = progress[w.id];
    if (!p || p.box >= 5) return false;  // 未学習やマスターは除外
    return p.due <= today;
  }).length;
}

/** 本日まだ導入できる新規語数を返す */
function countNewAvailableToday() {
  const today = getToday();
  const usedToday = introCount[introKey(today)] || 0;
  return Math.max(0, settings.newPerDay - usedToday);
}

// ============================================================
// セッションキューの組み立て（§3.5）
// ============================================================

function buildSessionQueue() {
  const today = getToday();
  const targets = getTargetWords();
  const queue = [];

  // 1. 復習期限が来たカードを due の古い順で追加
  const dueCards = targets
    .filter(w => {
      const p = progress[w.id];
      if (!p || p.box >= 5) return false;
      return p.due <= today;
    })
    .sort((a, b) => {
      const da = progress[a.id].due;
      const db = progress[b.id].due;
      return da < db ? -1 : da > db ? 1 : 0;
    });

  for (const w of dueCards) {
    if (queue.length >= settings.sessionSize) break;
    queue.push(w.id);
  }

  // 2. 新規カードで補充（登録日の古い順、日次上限あり）
  const newAvailable = countNewAvailableToday();
  if (queue.length < settings.sessionSize && newAvailable > 0) {
    const newCards = targets
      .filter(w => {
        const p = progress[w.id];
        return !p || p.box === 0;  // 未学習
      })
      .sort((a, b) => {
        // 自分で選んだ単語を先に出す。登録日順だけだと5000語以上の後ろに回ってしまうため
        if (Boolean(a.isUser) !== Boolean(b.isUser)) return a.isUser ? -1 : 1;
        // 登録日の古い順
        if (a.regDate < b.regDate) return -1;
        if (a.regDate > b.regDate) return 1;
        return a.id - b.id;
      });

    let newAdded = 0;
    for (const w of newCards) {
      if (queue.length >= settings.sessionSize) break;
      if (newAdded >= newAvailable) break;
      queue.push(w.id);
      newAdded++;
    }
  }

  return queue;
}

// ============================================================
// 採点ロジック（§3.3） - grade(cardId, '正解' or '不正解')
// ============================================================

/**
 * カードを採点し、進捗を更新する。
 * @param {number} cardId - カードのID
 * @param {boolean} isCorrect - true=正解、false=不正解
 */
function grade(cardId, isCorrect) {
  const today = getToday();
  const p = progress[cardId] || { box: 0, due: today, correct: 0, wrong: 0, last: today };

  if (isCorrect) {
    // 正解: 箱を1つ上げ、次回出題日を先に延ばす
    p.box = Math.min(p.box + 1, 5);
    p.due = addDays(today, INTERVAL_DAYS[p.box]);
    p.correct += 1;
    sessionStats.correct++;
  } else {
    // 不正解: 箱を1にリセット、即復習対象に
    p.box = 1;
    p.due = today;
    p.wrong += 1;
    sessionStats.wrong++;
  }

  p.last = today;
  progress[cardId] = p;
  saveProgress();
}

// ============================================================
// 画面切り替え
// ============================================================

const screens = {
  home: document.getElementById('screen-home'),
  study: document.getElementById('screen-study'),
  result: document.getElementById('screen-result'),
  settings: document.getElementById('screen-settings'),
};

function showScreen(name) {
  for (const [key, el] of Object.entries(screens)) {
    if (key === name) {
      el.classList.remove('hidden');
      el.classList.add('active');
    } else {
      el.classList.remove('active');
      el.classList.add('hidden');
    }
  }
}

// ============================================================
// ホーム画面の更新
// ============================================================

function updateHomeScreen() {
  const stats = countStats();
  const dueCount = countDueToday();
  const newAvail = countNewAvailableToday();
  const total = stats.total;

  document.getElementById('stat-due').textContent = dueCount;
  document.getElementById('stat-new').textContent = newAvail;

  document.getElementById('count-mastered').textContent = stats.mastered;
  document.getElementById('count-learning').textContent = stats.learning;
  document.getElementById('count-new').textContent = stats.newCards;
  document.getElementById('count-total').textContent = total;

  // 進捗バー（全体幅に対する割合）
  const masteredPct = total > 0 ? (stats.mastered / total * 100).toFixed(1) : 0;
  const learningPct = total > 0 ? (stats.learning / total * 100).toFixed(1) : 0;
  document.getElementById('bar-mastered').style.width = masteredPct + '%';
  document.getElementById('bar-learning').style.width = learningPct + '%';

  // 学習開始ボタンの有効/無効
  const canStart = dueCount > 0 || newAvail > 0;
  const btnStart = document.getElementById('btn-start');
  const noMsg = document.getElementById('no-cards-message');
  btnStart.textContent = `学習を始める（${settings.sessionSize}${cardUnit()}）`;
  document.getElementById('total-unit').textContent = cardUnit();
  document.querySelectorAll('.deck-btn').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.deck === settings.deck));
  });
  btnStart.disabled = !canStart;
  noMsg.classList.toggle('hidden', canStart);
}

// ============================================================
// 学習画面 - カード表示
// ============================================================

function escapeHtml(str) {
  // XSS対策: HTML特殊文字をエスケープ
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** キューの先頭のカードを表示する */
function showNextCard() {
  if (sessionQueue.length === 0 || sessionProcessed >= MAX_SESSION_CARDS) {
    finishSession();
    return;
  }

  currentCardId = sessionQueue.shift();
  const word = allWords.find(w => w.id === currentCardId);
  if (!word) {
    // データが見つからない場合は次へ
    showNextCard();
    return;
  }

  isFront = true;

  // 進捗インジケータ更新
  const total = settings.sessionSize;
  const done = sessionProcessed;
  document.getElementById('progress-text').textContent = `${done} / ${total}`;
  const pct = total > 0 ? (done / total * 100) : 0;
  document.getElementById('progress-fill').style.width = pct + '%';

  // カード内容をセット
  document.getElementById('dict-badge').textContent = word.dict;

  if (word.dict === '英和') {
    // 英和: 表=英単語、裏=日本語の意味
    document.getElementById('word-front').textContent = word.headword;
    document.getElementById('word-front-back').textContent = word.headword;
  } else {
    // 和英: 表=日本語、裏=英語表現
    document.getElementById('word-front').textContent = word.headword;
    document.getElementById('word-front-back').textContent = word.headword;
  }

  document.getElementById('word-meaning').innerHTML = escapeHtml(word.meaning);
  document.getElementById('word-meta').textContent =
    `${word.dict} / 登録日: ${word.regDate}`;
  showUserCardExtras(word);
  showLiteraryExample(word);
  showDeckExtras(word);

  // 表面のみ表示、裏面と採点ボタンを隠す
  document.querySelector('.card-front').classList.remove('hidden');
  document.querySelector('.card-back').classList.add('hidden');
  document.getElementById('grade-buttons').classList.add('hidden');
}

/** 例文の中の見出し語（活用形）だけを <mark> で囲む。innerHTML を使わず要素を組み立てる */
function fillHighlighted(el, sentence, form) {
  el.replaceChildren();
  const i = form ? sentence.indexOf(form) : -1;
  if (i < 0) {
    el.textContent = sentence;
    return;
  }
  const mark = document.createElement('mark');
  mark.textContent = form;
  el.append(sentence.slice(0, i), mark, sentence.slice(i + form.length));
}

/** 英和カードで例文があれば、表面に原文、裏面に原文・訳・出典を出す */
function showLiteraryExample(word) {
  const ex = word.dict === '英和' && !word.isUser ? literaryExamples[word.headword] : null;
  const front = document.getElementById('lit-front');
  const back = document.getElementById('lit-back');
  front.classList.toggle('hidden', !ex);
  back.classList.toggle('hidden', !ex);
  if (!ex) return;
  fillHighlighted(front, ex.en, ex.form);
  fillHighlighted(document.getElementById('lit-back-en'), ex.en, ex.form);
  document.getElementById('lit-back-ja').textContent = `訳: ${ex.ja}`;
  // 著作権の切れた文学に用例がない現代語は作例にしたため、出典の代わりにそう示す
  document.getElementById('lit-back-source').textContent = ex.work ? `— ${ex.author}『${ex.work}』` : '— 作例（文学作品に用例がないため作成）';
}

/** 文法・イディオムのカードだけ、要点・例文・出典を出す。表は文になることが多いので文字を小さくする */
function showDeckExtras(word) {
  const isDeck = Boolean(word.deck);
  document.getElementById('word-front').classList.toggle('is-sentence', isDeck);
  document.getElementById('word-front-back').classList.toggle('is-sentence', isDeck);
  const box = document.getElementById('deck-extras');
  box.classList.toggle('hidden', !isDeck);
  if (!isDeck) return;
  document.getElementById('deck-note').textContent = word.note;
  document.getElementById('deck-example').textContent = word.example;
  document.getElementById('deck-example-ja').textContent = word.translation ? `訳: ${word.translation}` : '';
  document.getElementById('word-meta').textContent = `${word.deck} / ${word.source}`;
}

/** ホームのデッキ切り替え。設定に保存して次回もそのデッキで開く */
function selectDeck(deck) {
  if (!DECKS.includes(deck)) return;
  settings.deck = deck;
  saveSettings();
  updateHomeScreen();
}

/** 取りこんだ単語だけ、例文・訳文と「意味を書き足す」欄を出す */
function showUserCardExtras(word) {
  const box = document.getElementById('user-card-extras');
  box.classList.toggle('hidden', !word.isUser);
  document.getElementById('meaning-edit').classList.add('hidden');
  if (!word.isUser) return;
  if (!word.meaning) {
    document.getElementById('word-meaning').textContent = '（意味はまだありません）';
  }
  document.getElementById('word-example').textContent = word.example;
  document.getElementById('word-example-ja').textContent = word.translation ? `訳: ${word.translation}` : '';
  document.getElementById('word-meta').textContent = `文型クイズ / ${word.source} / 登録日: ${word.regDate}`;
  document.getElementById('btn-edit-meaning').textContent = word.meaning ? '意味を直す' : '意味を書き足す';
}

function openMeaningEdit(event) {
  event.stopPropagation();
  const word = allWords.find(w => w.id === currentCardId);
  document.getElementById('input-meaning').value = word.meaning;
  document.getElementById('meaning-edit').classList.remove('hidden');
  document.getElementById('input-meaning').focus();
}

function saveMeaning(event) {
  event.stopPropagation();
  const word = allWords.find(w => w.id === currentCardId);
  const meaning = document.getElementById('input-meaning').value.trim();
  word.meaning = meaning;
  userWords[word.id - USER_ID_BASE].meaning = meaning;
  saveUserWords();
  document.getElementById('word-meaning').textContent = meaning || '（意味はまだありません）';
  document.getElementById('meaning-edit').classList.add('hidden');
  document.getElementById('btn-edit-meaning').textContent = meaning ? '意味を直す' : '意味を書き足す';
}

/** カードをめくる（表→裏） */
function flipCard() {
  if (!isFront) return;  // すでに裏面なら何もしない
  isFront = false;
  document.querySelector('.card-front').classList.add('hidden');
  document.querySelector('.card-back').classList.remove('hidden');
  document.getElementById('grade-buttons').classList.remove('hidden');
}

// ============================================================
// セッション開始 / 終了
// ============================================================

function startSession() {
  const queue = buildSessionQueue();

  if (queue.length === 0) {
    return;  // ホーム画面でボタンが無効化されているはずだが念のため
  }

  sessionQueue = queue;
  sessionProcessed = 0;
  sessionStats = { correct: 0, wrong: 0, newCards: 0, reviewCards: 0 };

  // 新規 / 復習の内訳を記録
  const today = getToday();
  for (const id of queue) {
    const p = progress[id];
    if (!p || p.box === 0) {
      sessionStats.newCards++;
    } else {
      sessionStats.reviewCards++;
    }
  }

  // 今日の新規導入カウントを増やす
  const newCardsInSession = sessionStats.newCards;
  const key = introKey(today);
  introCount[key] = (introCount[key] || 0) + newCardsInSession;
  saveIntroCount();

  showScreen('study');
  showNextCard();
}

function finishSession() {
  // 結果画面を組み立てる
  const total = sessionStats.correct + sessionStats.wrong;

  document.getElementById('result-correct').textContent = sessionStats.correct;
  document.getElementById('result-total').textContent = total;
  document.getElementById('result-new').textContent = sessionStats.newCards;
  document.getElementById('result-review').textContent = sessionStats.reviewCards;

  // 次回の復習スケジュールを計算
  const today = getToday();
  const schedule = {};  // { 'YYYY-MM-DD': 件数 }

  for (const w of allWords) {
    const p = progress[w.id];
    if (!p || p.box >= 5 || removedIds.has(w.id)) continue;
    if (p.due > today) {
      schedule[p.due] = (schedule[p.due] || 0) + 1;
    }
  }

  const scheduleEl = document.getElementById('result-schedule');
  const sortedDates = Object.keys(schedule).sort();

  if (sortedDates.length > 0) {
    let html = '<p style="font-weight:600;margin-bottom:6px;">次の復習予定</p>';
    // 最大5件まで表示
    for (const date of sortedDates.slice(0, 5)) {
      const diff = Math.round((new Date(date) - new Date(today + 'T00:00:00')) / 86400000);
      const label = diff === 1 ? '明日' : `${diff}日後`;
      html += `<p>${label} (${date}): ${schedule[date]} 語</p>`;
    }
    scheduleEl.innerHTML = html;
  } else {
    scheduleEl.innerHTML = '<p>現在、スケジュールされた復習はありません。</p>';
  }

  showScreen('result');
}

// ============================================================
// 採点ボタン押下時の処理
// ============================================================

function handleGrade(isCorrect) {
  if (currentCardId === null) return;

  const wasNew = !progress[currentCardId] || progress[currentCardId].box === 0;

  grade(currentCardId, isCorrect);
  sessionProcessed++;

  if (!isCorrect) {
    // 不正解: セッションキューの末尾に戻す（§3.3 / §3.5）
    sessionQueue.push(currentCardId);
  }

  showNextCard();
}

// ============================================================
// 設定画面
// ============================================================

function openSettings() {
  // 現在の設定値をフォームに反映
  document.getElementById('setting-session-size').value = settings.sessionSize;
  document.getElementById('setting-new-per-day').value = settings.newPerDay;
  document.getElementById('setting-direction').value = settings.direction;

  document.getElementById('input-remove-search').value = '';
  renderRemoveResults();
  renderRemovedList();

  const info = document.getElementById('settings-word-count');
  info.textContent = `読み込み済み: ${allWords.length} 語`;

  showScreen('settings');
}

function saveSettingsUI() {
  settings.sessionSize = parseInt(document.getElementById('setting-session-size').value, 10) || 20;
  settings.newPerDay   = parseInt(document.getElementById('setting-new-per-day').value, 10) || 10;
  settings.direction   = document.getElementById('setting-direction').value;
  saveSettings();

  // 「保存しました」メッセージを一時表示
  const msg = document.getElementById('settings-saved-msg');
  msg.classList.remove('hidden');
  setTimeout(() => msg.classList.add('hidden'), 2000);
}

// ============================================================
// エクスポート / インポート / リセット（§4-D）
// ============================================================

function exportProgress() {
  const data = {
    exportedAt: new Date().toISOString(),
    progress,
    introCount,
    removedIds: [...removedIds],
  };
  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url  = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = `flashcard-progress-${getToday()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function importProgress(file) {
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const data = JSON.parse(e.target.result);
      if (data.progress) {
        progress = data.progress;
        saveProgress();
      }
      if (data.introCount) {
        introCount = data.introCount;
        saveIntroCount();
      }
      if (Array.isArray(data.removedIds)) {
        removedIds = new Set(data.removedIds);
        saveRemoved();
      }
      alert('インポートが完了しました。');
    } catch {
      alert('ファイルの読み込みに失敗しました。正しい形式のJSONファイルを選択してください。');
    }
  };
  reader.readAsText(file);
}

function resetProgress() {
  if (!confirm('本当に進捗をすべてリセットしますか？\nこの操作は元に戻せません。')) return;
  progress = {};
  introCount = {};
  saveProgress();
  saveIntroCount();
  alert('進捗をリセットしました。');
  updateHomeScreen();
}

// ============================================================
// 覚えたカードの削除
// ============================================================

/** 学習中のカードを削除して次へ。間違えて押しても設定画面から戻せる */
function removeCurrentCard(event) {
  event.stopPropagation();
  if (currentCardId === null) return;
  if (!confirm('このカードを削除して、今後出題しないようにしますか？\n（設定画面の「単語の削除」から戻せます）')) return;
  removedIds.add(currentCardId);
  saveRemoved();
  // ✗ で末尾に戻したぶんも残さない
  sessionQueue = sessionQueue.filter(id => id !== currentCardId);
  showNextCard();
}

/** 見出し語・意味・削除/戻すボタンを持つ1行。外部データなので textContent で入れる */
function createRemoveRow(word, label, onTap) {
  const li = document.createElement('li');
  const text = document.createElement('span');
  text.className = 'remove-word';
  text.textContent = word.headword;
  const meaning = document.createElement('span');
  meaning.className = 'remove-meaning';
  meaning.textContent = (word.meaning || '').slice(0, 40);
  text.appendChild(meaning);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = label === '削除' ? 'btn-small btn-remove' : 'btn-small';
  btn.textContent = label;
  btn.addEventListener('click', onTap);
  li.append(text, btn);
  return li;
}

/** 検索欄に入れた文字で始まる見出し語を、削除候補として並べる */
function renderRemoveResults() {
  const list = document.getElementById('remove-results');
  list.replaceChildren();
  const query = document.getElementById('input-remove-search').value.trim().toLowerCase();
  if (!query) return;
  const hits = getTargetWords()
    .filter(w => w.headword.toLowerCase().startsWith(query))
    .slice(0, MAX_REMOVE_RESULTS);
  for (const w of hits) {
    list.appendChild(createRemoveRow(w, '削除', () => setRemoved(w.id, true)));
  }
}

/** 削除済みのうち、いまのデッキのものだけ並べる（他デッキのものが混ざると探しにくいため） */
function renderRemovedList() {
  const list = document.getElementById('removed-list');
  list.replaceChildren();
  const removed = getDeckWords().filter(w => removedIds.has(w.id));
  document.getElementById('removed-count').textContent = removed.length;
  for (const w of removed) {
    list.appendChild(createRemoveRow(w, '戻す', () => setRemoved(w.id, false)));
  }
}

function setRemoved(id, isRemoved) {
  if (isRemoved) removedIds.add(id);
  else removedIds.delete(id);
  saveRemoved();
  renderRemoveResults();
  renderRemovedList();
}

// ============================================================
// 文型クイズからの取りこみ
// ============================================================

/** コピーされた文字列から単語の配列を取り出す。形が違えば null */
function parseQuizWords(text) {
  const trimmed = (text || '').trim();
  if (!trimmed.startsWith(WORDS_HEADER)) return null;
  try {
    const list = JSON.parse(trimmed.slice(WORDS_HEADER.length));
    return Array.isArray(list) ? list.filter(w => w && typeof w.word === 'string' && w.word.trim()) : null;
  } catch {
    return null;
  }
}

/** 比べるときは大文字小文字・アポストロフィの形・ハイフンと空白の有無を無視する（to-morrow と tomorrow を同じ語とみなすため） */
function normalizeKey(text) {
  return text.toLowerCase().replace(/’/g, "'").replace(/[-\s]/g, '');
}

/**
 * 見出し語から、同じ語とみなす綴りをすべて出す。
 * CSV は「rumor, ⦅英⦆-mour」「breath(-)taking」「chaperon(e)」のように別の綴りを略して書いているので展開する
 */
function headwordKeys(headword) {
  const variants = headword.split(',').map(v => v.replace(/⦅[^⦆]*⦆/g, '').trim()).filter(Boolean);
  const base = variants[0] || '';
  // 「-fold」「de-」のような接辞の項目は、ふつうの単語と取り違えないよう比べる対象にしない
  if (base.startsWith('-') || base.endsWith('-')) return [];
  const keys = [];
  for (const v of variants) {
    if (v.endsWith('-')) continue;
    if (v.startsWith('-')) {
      // 「-mour」は元の綴りの最後の m 以降を置きかえる意味（rumor → rumour）
      const fragment = v.slice(1);
      const at = base.lastIndexOf(fragment[0]);
      if (at > 0) keys.push(base.slice(0, at) + fragment);
      continue;
    }
    keys.push(v.replace(/\(([\w-]+)\)/g, ''), v.replace(/\(([\w-]+)\)/g, '$1'));
  }
  return keys.map(normalizeKey).filter(Boolean);
}

/** まだ英和カードにない単語だけ追加する。すでにある語（CSV・取りこみ済み・その変化形）は飛ばす */
function addQuizWords(list) {
  const known = new Set(allWords.filter(w => w.dict === '英和').flatMap(w => headwordKeys(w.headword)));
  let added = 0;
  for (const w of list) {
    const headword = w.word.trim();
    // 対訳アプリは元の形（drank なら drink）も送ってくるので、それも合わせて比べる
    const keys = [headword, ...(Array.isArray(w.bases) ? w.bases : [])].map(k => normalizeKey(String(k)));
    if (keys.some(k => known.has(k))) continue;
    keys.forEach(k => known.add(k));
    userWords.push({
      headword,
      meaning: String(w.meaning || ''),
      example: String(w.sentence || ''),
      translation: String(w.translation || ''),
      source: String(w.source || ''),
      bases: Array.isArray(w.bases) ? w.bases.map(String) : [],
      regDate: getToday(),
    });
    added++;
  }
  saveUserWords();
  allWords = allWords.filter(w => !w.isUser).concat(toUserCards());
  return { added, skipped: list.length - added };
}

/**
 * 取りこみ済みの語と同じとみなす綴り。保存した元の形に加え、
 * 元の形を保存する前に対訳アプリから取りこんだ語は、意味欄の「drink：…」から元の形を拾う
 */
function userWordKeys(u) {
  const fromMeaning = String(u.meaning || '').split(' ／ ')
    .map(part => part.split('：')[0].trim())
    .filter(head => /^[A-Za-z][A-Za-z' -]*$/.test(head));
  return [u.headword, ...(u.bases || []), ...fromMeaning].map(k => normalizeKey(String(k)));
}

/**
 * 重複判定を広げる前に二重登録された語を1回だけ整理する。
 * 先にあった方を残し、後の方は削除済み扱いにする（配列から消すと ID がずれて進捗が別の語に付くため）
 */
function hideDuplicateUserWords() {
  try {
    if (localStorage.getItem(KEY_DEDUPE_DONE)) return 0;
  } catch {
    return 0;
  }
  const known = new Set(allWords.filter(w => w.dict === '英和' && !w.isUser).flatMap(w => headwordKeys(w.headword)));
  let hidden = 0;
  userWords.forEach((u, i) => {
    const keys = userWordKeys(u);
    if (keys.some(k => known.has(k))) {
      removedIds.add(USER_ID_BASE + i);
      hidden++;
    } else {
      keys.forEach(k => known.add(k));
    }
  });
  saveRemoved();
  try { localStorage.setItem(KEY_DEDUPE_DONE, '1'); } catch { /* 次回また整理するだけなので問題ない */ }
  return hidden;
}

function importQuizText(text) {
  const msg = document.getElementById('import-words-msg');
  const list = parseQuizWords(text);
  if (!list) {
    msg.textContent = '送られた単語が見つかりませんでした。文型クイズか対訳アプリで「単語帳へ送る」を押してから、もう一度お試しください。';
    return false;
  }
  const { added, skipped } = addQuizWords(list);
  msg.textContent = `${added}語を追加しました。` + (skipped > 0 ? `（${skipped}語はすでに登録済み）` : '');
  document.getElementById('paste-box').classList.add('hidden');
  updateHomeScreen();
  return true;
}

/** クリップボードを読めない環境では、貼り付け欄を出して手で貼ってもらう */
async function handleImportQuizWords() {
  try {
    const text = await navigator.clipboard.readText();
    if (importQuizText(text)) return;
  } catch {
    /* 読み取りを断られた・未対応 */
  }
  document.getElementById('paste-box').classList.remove('hidden');
  document.getElementById('input-paste').focus();
}

/** 開いたとき・画面に戻ったときにクリップボードを見て、送られた単語があれば自動で取りこむ */
async function autoImportFromClipboard() {
  if (!navigator.clipboard || !navigator.clipboard.readText || document.visibilityState !== 'visible') return;
  let text = '';
  try {
    text = await navigator.clipboard.readText();
  } catch {
    return; // 読み取りを許可されていない環境では、これまでどおりボタンで取りこむ
  }
  if (!text.trim().startsWith(WORDS_HEADER)) return;
  // 同じ内容を開くたびに取りこみ直すと「登録済み」の表示が毎回出るので、前回と同じなら何もしない
  let last = '';
  try { last = localStorage.getItem(KEY_LAST_AUTO_IMPORT) || ''; } catch { /* 読めなければ毎回取りこむ */ }
  if (text === last) return;
  try { localStorage.setItem(KEY_LAST_AUTO_IMPORT, text); } catch { /* 保存できなくても取りこみは続ける */ }
  importQuizText(text);
}

// ============================================================
// キーボード操作（§4-B）
// ============================================================

document.addEventListener('keydown', (e) => {
  const studyScreen = document.getElementById('screen-study');
  if (!studyScreen.classList.contains('active')) return;
  // 意味の入力中にスペースやEnterでカードが進まないようにする
  if (e.target.tagName === 'TEXTAREA') return;

  switch (e.key) {
    case ' ':
    case 'Enter':
      e.preventDefault();
      if (isFront) flipCard();
      break;
    case '1':
    case 'ArrowLeft':
      if (!isFront) handleGrade(false);  // ✗
      break;
    case '2':
    case 'ArrowRight':
      if (!isFront) handleGrade(true);   // ◯
      break;
  }
});

// ============================================================
// イベントリスナーの設定
// ============================================================

function setupEventListeners() {
  // ホーム
  document.getElementById('btn-start').addEventListener('click', startSession);
  document.querySelectorAll('.deck-btn').forEach(btn => {
    btn.addEventListener('click', () => selectDeck(btn.dataset.deck));
  });
  document.getElementById('btn-settings').addEventListener('click', openSettings);
  document.getElementById('btn-import-words').addEventListener('click', handleImportQuizWords);
  document.getElementById('btn-paste-import').addEventListener('click', () => {
    importQuizText(document.getElementById('input-paste').value);
  });

  // 学習
  document.getElementById('flashcard').addEventListener('click', () => {
    if (isFront) flipCard();
  });
  document.getElementById('btn-correct').addEventListener('click', () => handleGrade(true));
  document.getElementById('btn-wrong').addEventListener('click', () => handleGrade(false));
  document.getElementById('btn-edit-meaning').addEventListener('click', openMeaningEdit);
  document.getElementById('btn-save-meaning').addEventListener('click', saveMeaning);
  document.getElementById('btn-remove-card').addEventListener('click', removeCurrentCard);
  document.getElementById('meaning-edit').addEventListener('click', e => e.stopPropagation());
  document.getElementById('btn-quit').addEventListener('click', () => {
    if (confirm('学習を終了してホームに戻りますか？')) {
      showScreen('home');
      updateHomeScreen();
    }
  });

  // 結果
  document.getElementById('btn-home').addEventListener('click', () => {
    showScreen('home');
    updateHomeScreen();
  });
  document.getElementById('btn-more').addEventListener('click', () => {
    showScreen('home');
    updateHomeScreen();
    // 少し遅らせてセッション開始（UIが更新されてから）
    setTimeout(startSession, 100);
  });

  // 設定
  document.getElementById('btn-settings-back').addEventListener('click', () => {
    showScreen('home');
    updateHomeScreen();
  });
  document.getElementById('btn-save-settings').addEventListener('click', saveSettingsUI);
  document.getElementById('btn-export').addEventListener('click', exportProgress);
  document.getElementById('input-import').addEventListener('change', (e) => {
    if (e.target.files[0]) importProgress(e.target.files[0]);
    e.target.value = '';  // 同じファイルを再選択できるようリセット
  });
  document.getElementById('btn-reset').addEventListener('click', resetProgress);
  document.getElementById('input-remove-search').addEventListener('input', renderRemoveResults);
}

// ============================================================
// アプリの起動
// ============================================================

async function init() {
  // localStorage からデータを読み込む
  loadProgress();
  loadSettings();
  loadIntroCount();
  loadUserWords();
  loadRemoved();

  try {
    // CSV を読み込む
    const [csvWords, , deckCards] = await Promise.all([loadCSV(), loadExamples(), loadDeckCards()]);
    allWords = csvWords.concat(toUserCards(), deckCards);

    // ホーム画面のローディング表示を消して、コンテンツを表示
    document.getElementById('loading-message').classList.add('hidden');
    document.getElementById('home-content').classList.remove('hidden');

    // イベントリスナーを設定
    setupEventListeners();

    const hidden = hideDuplicateUserWords();
    if (hidden > 0) {
      document.getElementById('import-words-msg').textContent =
        `二重に登録されていた${hidden}語を整理しました（設定の削除済み一覧から戻せます）。`;
    }

    // ホーム画面の統計を更新
    updateHomeScreen();

    // 対訳アプリなどから送った単語を、ボタンを押さなくても取りこむ
    autoImportFromClipboard();
    window.addEventListener('focus', autoImportFromClipboard);

    // PWA: Service Worker を登録
    if ('serviceWorker' in navigator) {
      // 更新で SW が入れ替わったら1回だけ読み直す（そうしないと開いている画面が古いまま残る）
      const hadController = Boolean(navigator.serviceWorker.controller);
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController) location.reload();
      });
      navigator.serviceWorker.register('service-worker.js')
        .then(() => console.log('Service Worker 登録完了'))
        .catch(e => console.warn('Service Worker 登録失敗:', e));
    }

    console.log('✅ アプリ起動完了');
  } catch (err) {
    document.getElementById('loading-message').innerHTML =
      '<p style="color:red;">単語データの読み込みに失敗しました。<br>' +
      '<small>ローカルサーバー経由でアクセスしてください</small></p>';
    console.error('起動エラー:', err);
  }
}

// DOMが読み込まれてから起動
document.addEventListener('DOMContentLoaded', init);
