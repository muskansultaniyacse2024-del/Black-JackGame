'use strict';

/* =========================================================
   CONSTANTS AND STATE
   ========================================================= */
const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const START_BALANCE = 1000;
const MIN_BET = 10;

const state = {
  deck: [],
  player: [],
  dealer: [],
  balance: START_BALANCE,
  bet: MIN_BET,        // bet selected for the next round
  roundBet: 0,         // bet locked in for the current round (doubles on Double Down)
  phase: 'betting',    // 'betting' | 'playing' | 'over'
  busy: false,         // true while animations run, blocks all actions
  hideHole: false,     // dealer's second card face down
  stats: { wins: 0, losses: 0, pushes: 0 },
  sound: true
};

const $ = id => document.getElementById(id);
const ui = {
  dealerHand: $('dealerHand'), playerHand: $('playerHand'),
  dealerScore: $('dealerScore'), playerScore: $('playerScore'),
  balance: $('balance'), bet: $('bet'),
  wins: $('wins'), losses: $('losses'), pushes: $('pushes'),
  message: $('message'), msgMain: $('msgMain'), msgSub: $('msgSub'),
  chips: $('chips'), soundBtn: $('soundBtn'),
  deal: $('dealBtn'), hit: $('hitBtn'), stand: $('standBtn'),
  double: $('doubleBtn'), newGame: $('newBtn')
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/* =========================================================
   GAME LOGIC (no DOM access)
   ========================================================= */

/** Builds a standard 52-card deck: every rank in every suit, once. */
function createDeck() {
  const deck = [];
  for (const suit of SUITS) for (const rank of RANKS) deck.push({ rank, suit });
  return deck;
}

/** Fisher-Yates shuffle, returns the same array. */
function shuffle(deck) {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/** Hand total. Aces count as 11 and drop to 1 as needed to avoid busting. */
function handTotal(cards) {
  let total = 0, aces = 0;
  for (const { rank } of cards) {
    if (rank === 'A') { total += 11; aces++; }
    else if ('JQK'.includes(rank)) total += 10;
    else total += Number(rank);
  }
  while (total > 21 && aces > 0) { total -= 10; aces--; }
  return total;
}

const isBlackjack = cards => cards.length === 2 && handTotal(cards) === 21;

/** Returns the bet money paid back to the player (stake included). */
function payout(outcome, bet) {
  switch (outcome) {
    case 'blackjack': return bet * 2.5;   // 3:2 plus stake
    case 'win':       return bet * 2;     // 1:1 plus stake
    case 'push':      return bet;         // stake returned
    default:          return 0;           // lose / bust
  }
}

/** Compares final hands (player has not busted). */
function compareHands() {
  const p = handTotal(state.player), d = handTotal(state.dealer);
  if (d > 21 || p > d) return 'win';
  return p === d ? 'push' : 'lose';
}

/* =========================================================
   SOUND (tiny Web Audio beeps, created on first use)
   ========================================================= */
let audioCtx = null;
function tone(freq, start, length, type = 'sine') {
  const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
  osc.type = type; osc.frequency.value = freq;
  gain.gain.setValueAtTime(.12, audioCtx.currentTime + start);
  gain.gain.exponentialRampToValueAtTime(.001, audioCtx.currentTime + start + length);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(audioCtx.currentTime + start);
  osc.stop(audioCtx.currentTime + start + length);
}
function sfx(name) {
  if (!state.sound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (name === 'deal') tone(300, 0, .08, 'triangle');
    if (name === 'flip') tone(520, 0, .12, 'triangle');
    if (name === 'win')  [523, 659, 784].forEach((f, i) => tone(f, i * .12, .2));
    if (name === 'lose') [260, 200].forEach((f, i) => tone(f, i * .15, .25, 'sawtooth'));
    if (name === 'push') tone(400, 0, .2);
  } catch (e) { /* audio unavailable, ignore */ }
}

/* =========================================================
   RENDERING
   ========================================================= */

/** Creates a card element; faceDown cards show the back until revealed. */
function createCardElement(card, faceDown) {
  const el = document.createElement('div');
  el.className = 'card' + (faceDown ? ' down' : '') + ('♥♦'.includes(card.suit) ? ' red' : '');
  el.innerHTML =
    '<div class="inner">' +
      '<div class="face front">' +
        `<span class="corner">${card.rank}<br>${card.suit}</span>` +
        `<span class="pip">${card.suit}</span>` +
        `<span class="corner br">${card.rank}<br>${card.suit}</span>` +
      '</div>' +
      '<div class="face back"></div>' +
    '</div>';
  return el;
}

function updateScores() {
  const dealerText = state.hideHole && state.dealer.length
    ? `${handTotal(state.dealer.slice(0, 1))} + ?`
    : handTotal(state.dealer);
  ui.dealerScore.textContent = dealerText;
  ui.playerScore.textContent = handTotal(state.player);
  ui.dealerScore.classList.toggle('bust', !state.hideHole && handTotal(state.dealer) > 21);
  ui.playerScore.classList.toggle('bust', handTotal(state.player) > 21);
}

function updateMoney() {
  ui.balance.textContent = state.balance;
  ui.bet.textContent = state.phase === 'betting' ? state.bet : state.roundBet;
  ui.wins.textContent = state.stats.wins;
  ui.losses.textContent = state.stats.losses;
  ui.pushes.textContent = state.stats.pushes;
}

/** Enables only the buttons that are valid right now. */
function updateControls() {
  const betting = state.phase === 'betting' && !state.busy;
  const playing = state.phase === 'playing' && !state.busy;
  ui.chips.querySelectorAll('button').forEach(b => { b.disabled = !betting; });
  ui.deal.disabled = !(betting && state.bet >= MIN_BET && state.bet <= state.balance);
  ui.hit.disabled = !playing;
  ui.stand.disabled = !playing;
  ui.double.disabled = !(playing && state.player.length === 2 && state.balance >= state.roundBet);
  ui.newGame.disabled = !(state.phase === 'over' && !state.busy);
}

function setMessage(main, sub = '', tone = '') {
  ui.msgMain.textContent = main;
  ui.msgSub.textContent = sub;
  ui.message.className = 'message ' + tone;
}

/* =========================================================
   ROUND FLOW
   ========================================================= */

/** Draws the top card into a hand and animates it onto the table. */
async function dealCard(hand, container, faceDown = false) {
  const card = state.deck.pop();
  hand.push(card);
  card.el = createCardElement(card, faceDown);
  container.appendChild(card.el);
  sfx('deal');
  updateScores();
  await sleep(380);
}

/** Flips the dealer's hidden card. */
async function revealHole() {
  if (!state.hideHole) return;
  state.hideHole = false;
  state.dealer[1].el.classList.remove('down');
  sfx('flip');
  updateScores();
  await sleep(650);
}

async function startRound() {
  if (state.phase !== 'betting' || state.busy) return;
  if (state.bet < MIN_BET || state.bet > state.balance) return;

  state.busy = true;
  state.roundBet = state.bet;
  state.balance -= state.roundBet;
  state.player = []; state.dealer = [];
  ui.playerHand.innerHTML = ''; ui.dealerHand.innerHTML = '';
  state.deck = shuffle(createDeck());
  state.phase = 'playing';
  state.hideHole = true;
  setMessage('Dealing…');
  updateMoney(); updateScores(); updateControls();

  await dealCard(state.player, ui.playerHand);
  await dealCard(state.dealer, ui.dealerHand);
  await dealCard(state.player, ui.playerHand);
  await dealCard(state.dealer, ui.dealerHand, true);

  // Naturals end the round immediately
  if (isBlackjack(state.player) || isBlackjack(state.dealer)) {
    await revealHole();
    const outcome = isBlackjack(state.player) && isBlackjack(state.dealer) ? 'push'
                  : isBlackjack(state.player) ? 'blackjack' : 'lose';
    endRound(outcome);
    return;
  }

  setMessage('Your move', 'Hit, stand or double down.');
  state.busy = false;
  updateControls();
}

function canAct() { return state.phase === 'playing' && !state.busy; }

async function hit() {
  if (!canAct()) return;
  state.busy = true; updateControls();
  await dealCard(state.player, ui.playerHand);
  const total = handTotal(state.player);
  if (total > 21) { await revealHole(); endRound('bust'); }
  else if (total === 21) await dealerTurn();   // nothing better to do at 21
  else { state.busy = false; updateControls(); }
}

async function stand() {
  if (!canAct()) return;
  state.busy = true; updateControls();
  await dealerTurn();
}

async function doubleDown() {
  if (!canAct() || state.player.length !== 2 || state.balance < state.roundBet) return;
  state.busy = true;
  state.balance -= state.roundBet;
  state.roundBet *= 2;
  updateMoney(); updateControls();
  await dealCard(state.player, ui.playerHand);
  if (handTotal(state.player) > 21) { await revealHole(); endRound('bust'); }
  else await dealerTurn();
}

/** Dealer reveals the hole card and hits until reaching at least 17. */
async function dealerTurn() {
  setMessage("Dealer's turn");
  await revealHole();
  while (handTotal(state.dealer) < 17) {
    await sleep(300);
    await dealCard(state.dealer, ui.dealerHand);
  }
  endRound(compareHands());
}

/** Settles the bet, updates stats and shows the result. */
function endRound(outcome) {
  const back = payout(outcome, state.roundBet);
  state.balance += back;
  const net = back - state.roundBet;
  state.phase = 'over';
  state.busy = false;
  state.hideHole = false;

  const results = {
    blackjack: ['BLACKJACK!', `Pays 3:2. You won ${net} coins.`, 'win'],
    win:       ['YOU WIN!', `You won ${net} coins.`, 'win'],
    lose:      ['YOU LOSE!', `You lost ${state.roundBet} coins.`, 'lose'],
    bust:      ['BUST!', `Over 21. You lost ${state.roundBet} coins.`, 'lose'],
    push:      ['PUSH! (DRAW)', 'Your bet is returned.', '']
  };
  const [main, sub, tone] = results[outcome];
  setMessage(main, sub, tone);

  if (outcome === 'win' || outcome === 'blackjack') state.stats.wins++;
  else if (outcome === 'push') state.stats.pushes++;
  else state.stats.losses++;

  sfx(tone === 'win' ? 'win' : tone === 'lose' ? 'lose' : 'push');

  if (state.balance < MIN_BET) {
    setMessage('GAME OVER', 'You are out of coins. Press New game to start again with 1000.', 'lose');
  }
  updateScores(); updateMoney(); updateControls();
}

/** Returns to the betting phase (restores the balance after a game over). */
function newGame() {
  if (state.phase !== 'over' || state.busy) return;
  if (state.balance < MIN_BET) state.balance = START_BALANCE;
  state.bet = Math.max(MIN_BET, Math.min(state.bet, Math.floor(state.balance / 10) * 10));
  state.player = []; state.dealer = [];
  ui.playerHand.innerHTML = ''; ui.dealerHand.innerHTML = '';
  state.phase = 'betting';
  setMessage('Place your bet', 'Pick your chips, then press Deal.');
  updateScores(); updateMoney(); updateControls();
}

/* =========================================================
   EVENTS
   ========================================================= */
ui.chips.addEventListener('click', e => {
  const btn = e.target.closest('button');
  if (!btn || state.phase !== 'betting' || state.busy) return;
  const maxBet = Math.floor(state.balance / 10) * 10;   // keeps all payouts whole numbers
  state.bet = btn.dataset.bet === 'clear'
    ? 0
    : Math.min(state.bet + Number(btn.dataset.bet), maxBet);
  updateMoney(); updateControls();
});

ui.deal.addEventListener('click', startRound);
ui.hit.addEventListener('click', hit);
ui.stand.addEventListener('click', stand);
ui.double.addEventListener('click', doubleDown);
ui.newGame.addEventListener('click', newGame);
ui.soundBtn.addEventListener('click', () => {
  state.sound = !state.sound;
  ui.soundBtn.textContent = state.sound ? 'Sound on' : 'Sound off';
  ui.soundBtn.setAttribute('aria-pressed', state.sound);
});

// Initial paint
state.phase = 'betting';
updateScores(); updateMoney(); updateControls();
