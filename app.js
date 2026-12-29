import { Chess } from './vendor/chess.js';
import { describeResult } from './results.js';
import { chooseImperfectMove } from './bot.js?v=20261229-4';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const screens = {home: $('#home'), friends: $('#friends'), game: $('#game')};
const levels = {Easy: 0, Medium: 4, Hard: 8};
const values = {p:1,n:3,b:3,r:5,q:9,k:0};
const pieceNames = {p:'pawn',n:'knight',b:'bishop',r:'rook',q:'queen',k:'king'};
let playerName = '';
let difficulty = 'Medium';
let roomMinutes = 10;
let game = new Chess();
let mode = 'local';
let flipped = false;
let selected = null;
let records = [];
let positions = new Map();
let clock = {w:600, b:600};
let lastTick = performance.now();
let started = false;
let paused = false;
let finished = false;
let resultText = '';
let resultProcessed = false;
let playerStats = {win:0,lose:0,draw:0};
let analysisEnabled = true;
let generation = 0;
let pendingMove = false;
let myColor = 'w';
let peer = null;
let connection = null;
let roomCode = '';
let isHost = false;
let guestReady = false;
let opponentName = '';
let roomGeneration = 0;
let menuPinned = false;
let hoverTimer = null;
let deferredBot = null;

class Engine {
  constructor() {
    // Khởi tạo Stockfish trong luồng riêng để bàn cờ vẫn phản hồi khi máy đang tính.
    this.worker = new Worker('vendor/stockfish-19-lite-single.js');
    this.tasks = [];
    this.current = null;
    this.ready = false;
    this.failed = false;
    this.worker.onmessage = (event) => this.receive(event.data);
    this.worker.onerror = () => this.fail();
    this.worker.postMessage('uci');
  }
  receive(message) {
    // Nhận kết quả UCI, lưu điểm và hoàn thành yêu cầu khi có nước đi tốt nhất.
    if (typeof message !== 'string') return;
    if (message === 'uciok') {
      this.worker.postMessage('setoption name Threads value 1');
      this.worker.postMessage('setoption name Hash value 16');
      this.worker.postMessage('isready');
      return;
    }
    if (message === 'readyok') { this.ready = true; this.pump(); return; }
    if (!this.current) return;
    const score = message.match(/\bscore (cp|mate) (-?\d+)/);
    if (message.startsWith('info ') && score) {
      const value = Number(score[2]);
      const cp = score[1] === 'mate' ? (value >= 0 ? 100000 : -100000) : value;
      this.current.score = cp * (this.current.fen.split(' ')[1] === 'w' ? 1 : -1);
    }
    if (message.startsWith('bestmove ')) {
      const move = message.split(' ')[1];
      const task = this.current;
      this.current = null;
      task.resolve({move: move && move !== '(none)' ? move : null, score: task.score});
      this.pump();
    }
  }
  analyze(fen, skill = 20, priority = false) {
    // Xếp yêu cầu phân tích; bot được ưu tiên để không phải đợi đánh giá cũ.
    if (this.failed) return Promise.reject(new Error('Stockfish unavailable'));
    return new Promise((resolve, reject) => {
      const task = {fen, skill, resolve, reject, score: 0};
      priority ? this.tasks.unshift(task) : this.tasks.push(task);
      this.pump();
    });
  }
  pump() {
    // Gửi lần lượt từng thế cờ cho Stockfish theo giao thức UCI.
    if (!this.ready || this.failed || this.current || !this.tasks.length) return;
    this.current = this.tasks.shift();
    this.worker.postMessage(`setoption name Skill Level value ${this.current.skill}`);
    this.worker.postMessage(`position fen ${this.current.fen}`);
    this.worker.postMessage('go movetime 250');
  }
  fail() {
    // Báo lỗi và giải phóng các yêu cầu khi Stockfish không khởi động được.
    this.failed = true;
    const error = new Error('Stockfish could not be loaded');
    if (this.current) this.current.reject(error);
    this.current = null;
    for (const task of this.tasks.splice(0)) task.reject(error);
    $('#evaluation').textContent = 'Stockfish unavailable';
    $('#best-move').textContent = 'Try refreshing the page.';
  }
}
let engine;
try { engine = new Engine(); } catch { $('#evaluation').textContent = 'Stockfish unavailable'; }

function showScreen(name) {
  // Chuyển giữa màn hình chính, phòng chờ và bàn cờ trong cùng trang.
  for (const [key, screen] of Object.entries(screens)) screen.hidden = key !== name;
}

function readName() {
  // Lấy tên đã lưu trên thiết bị và yêu cầu nhập nếu chưa có.
  try { playerName = (localStorage.getItem('chess.playerName') || '').trim(); } catch { playerName = ''; }
  $('#profile-name').textContent = playerName;
  loadStats();
  if (!playerName) openName();
}

function openName() {
  // Mở hộp tên bắt buộc, làm mờ nền và chọn sẵn tên cũ nếu đang đổi tên.
  $('#name-input').value = playerName;
  $('#name-error').textContent = '';
  if (!$('#name-dialog').open) $('#name-dialog').showModal();
  $('#name-input').focus();
  $('#name-input').select();
}

function setName(event) {
  // Kiểm tra và lưu tên cục bộ; không gửi tên lên máy chủ tài khoản.
  event.preventDefault();
  const name = $('#name-input').value.trim();
  if (!name || name.length > 32) { $('#name-error').textContent = 'Please enter a name of 1–32 characters.'; return; }
  try { localStorage.setItem('chess.playerName', name); }
  catch { $('#name-error').textContent = 'Could not save your name on this device.'; return; }
  playerName = name;
  $('#profile-name').textContent = name;
  loadStats();
  $('#name-dialog').close();
}

function loadStats() {
  // Đọc thống kê của tên hiện tại từ trình duyệt trên thiết bị này.
  playerStats = {win:0,lose:0,draw:0};
  if (playerName) {
    try {
      const stored = JSON.parse(localStorage.getItem(`chess.stats.v1:${playerName}`) || '{}');
      for (const key of Object.keys(playerStats)) if (Number.isSafeInteger(stored[key]) && stored[key] >= 0) playerStats[key] = stored[key];
    } catch { /* Dữ liệu cũ hoặc bộ nhớ không khả dụng thì dùng số mặc định. */ }
  }
  renderStats();
}

function renderStats() {
  // Cập nhật số thắng, thua và hòa ở góc màn hình chính.
  $('#wins-count').textContent = String(playerStats.win);
  $('#losses-count').textContent = String(playerStats.lose);
  $('#draws-count').textContent = String(playerStats.draw);
}

function showResult() {
  // Hiện kết quả và lưu thống kê một lần cho ván có kết quả rõ ràng.
  if (!finished || resultProcessed) return;
  const result = describeResult(resultText, mode, myColor);
  if (!result) return;
  resultProcessed = true;
  if (mode !== 'local' && ['win','lose','draw'].includes(result.kind)) {
    loadStats();
    playerStats[result.kind]++;
    try { localStorage.setItem(`chess.stats.v1:${playerName}`, JSON.stringify(playerStats)); } catch { /* Ván vẫn kết thúc nếu không lưu được. */ }
    renderStats();
  }
  const dialog = $('#result-dialog');
  dialog.dataset.result = result.kind;
  $('#result-title').textContent = result.title;
  $('#result-message').textContent = result.message;
  $('#result-again').hidden = mode === 'online';
  if (!dialog.open) dialog.showModal();
}

function keyFor(board) {
  // Lấy phần mô tả thế cờ dùng để đếm số lần lặp lại.
  return board.fen().split(' ').slice(0, 4).join(' ');
}

function updatePositionCount() {
  // Đếm số lần xuất hiện của thế cờ hiện tại trong ván.
  const key = keyFor(game);
  positions.set(key, (positions.get(key) || 0) + 1);
}

function gameResult() {
  // Xác định chiếu hết, hết nước, thiếu quân và các trường hợp hòa tự động.
  if (game.isCheckmate()) return `Checkmate · ${game.turn() === 'w' ? 'Black' : 'White'} wins`;
  if (game.isStalemate()) return 'Stalemate · Draw';
  if (game.isInsufficientMaterial()) return 'Insufficient material · Draw';
  if (Number(game.fen().split(' ')[4]) >= 150) return '75-move rule · Draw';
  if ((positions.get(keyFor(game)) || 0) >= 5) return 'Fivefold repetition · Draw';
  return '';
}

function canClaimDraw() {
  // Kiểm tra hòa 50 nước hoặc lặp ba lần, kể cả khi nước sắp đi tạo điều kiện hòa.
  if (Number(game.fen().split(' ')[4]) >= 100 || (positions.get(keyFor(game)) || 0) >= 3) return true;
  for (const move of game.moves({verbose:true})) {
    const copy = new Chess(game.fen());
    copy.move({from:move.from, to:move.to, promotion:move.promotion});
    if (Number(copy.fen().split(' ')[4]) >= 100 || (positions.get(keyFor(copy)) || 0) + 1 >= 3) return true;
  }
  return false;
}

function resetBoard(seconds = 600) {
  // Bắt đầu ván mới và đặt lại lịch sử, đồng hồ cùng kết quả phân tích.
  generation++;
  game = new Chess(); records = []; positions = new Map(); updatePositionCount();
  clock = {w:seconds,b:seconds}; lastTick = performance.now();
  started = false; paused = false; finished = false; resultText = ''; resultProcessed = false; selected = null; pendingMove = false; deferredBot = null;
  if ($('#result-dialog').open) $('#result-dialog').close();
  $('#pause').textContent = 'Pause';
  $('#evaluation').textContent = analysisEnabled ? 'Analyzing…' : 'Analysis is off';
  $('#best-move').textContent = analysisEnabled ? 'Best move: —' : 'Stockfish is off';
  $('#evaluation-white').style.height = '50%';
  updateStatus(); render(); analyzePosition();
}

function startGame(kind, seconds = Number($('#game-time').value)) {
  // Mở bàn cờ theo chế độ đã chọn và tạo ván với thời gian phù hợp.
  mode = kind;
  flipped = kind === 'online' && myColor === 'b';
  $('#game-time').value = String(seconds);
  $('#game-time').disabled = kind === 'online';
  $('#new-game').disabled = kind === 'online';
  $('#pause').disabled = kind === 'online';
  $('#game-mode').textContent = kind === 'online' ? 'PLAYING WITH A FRIEND' : kind === 'bot' ? 'PLAYING STOCKFISH' : 'TWO PLAYERS';
  showScreen('game'); resetBoard(seconds);
}

function playerLabel(side) {
  // Hiển thị tên người chơi cùng màu quân, phù hợp với từng chế độ.
  const color = side === 'w' ? 'WHITE' : 'BLACK';
  let name = '';
  if (mode === 'bot') name = side === 'w' ? playerName : 'Stockfish';
  else if (mode === 'online') name = side === myColor ? playerName : opponentName;
  return name ? `● ${name} · ${color}` : `● ${color}`;
}

function render() {
  // Vẽ 64 ô, quân cờ, tọa độ và các nước hợp lệ trên bàn cờ.
  const board = $('#board');
  const legal = selected ? game.moves({square:selected, verbose:true}) : [];
  const last = records.at(-1);
  board.replaceChildren();
  for (let row=0; row<8; row++) for (let col=0; col<8; col++) {
    const file = flipped ? 7-col : col;
    const rank = flipped ? row+1 : 8-row;
    const square = 'abcdefgh'[file] + rank;
    const piece = game.get(square);
    const button = document.createElement('button');
    button.type = 'button'; button.className = `square ${(row+col)%2 ? 'dark' : 'light'}`;
    button.setAttribute('aria-label', `${square}${piece ? ' '+(piece.color==='w'?'white ':'black ')+pieceNames[piece.type] : ''}`);
    if (last && (last.from === square || last.to === square)) button.classList.add('last');
    if (selected === square) button.classList.add('selected');
    if (piece?.type === 'k' && piece.color === game.turn() && game.isCheck()) button.classList.add('check');
    if (legal.some(m => m.to === square)) {
      const hint = document.createElement('span'); hint.className = `hint${piece ? ' capture' : ''}`; button.append(hint);
    }
    if (piece) {
      const image = document.createElement('img'); image.src = `pieces/${piece.color}${piece.type.toUpperCase()}.svg`; image.alt = ''; image.draggable = false; button.append(image);
    }
    if (col === 0) { const text=document.createElement('span'); text.className='coord rank'; text.textContent=rank; button.append(text); }
    if (row === 7) { const text=document.createElement('span'); text.className='coord file'; text.textContent='abcdefgh'[file]; button.append(text); }
    button.addEventListener('click', () => selectSquare(square)); board.append(button);
  }
  const top = flipped ? 'w' : 'b', bottom = flipped ? 'b' : 'w';
  $('#top-player').textContent = playerLabel(top);
  $('#bottom-player').textContent = playerLabel(bottom);
  $('#top-player').title = playerLabel(top); $('#bottom-player').title = playerLabel(bottom);
  renderClock(top, $('#top-clock')); renderClock(bottom, $('#bottom-clock'));
  const lines=[];
  for (let i=0;i<records.length;i+=2) {
    const a=records[i], b=records[i+1];
    lines.push(`${String(i/2+1).padStart(2)}.  ${(a.san+a.mark).padEnd(9)}${b ? b.san+b.mark : ''}`);
  }
  $('#history').textContent = lines.join('\n');
  $('#history').scrollTop = $('#history').scrollHeight;
}

function renderClock(side, element) {
  // Đổi số giây còn lại thành dạng phút:giây và làm nổi đồng hồ đang chạy.
  const seconds = Math.max(0, Math.ceil(clock[side]));
  element.textContent = `${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
  element.classList.toggle('active', started && !paused && !finished && game.turn() === side);
}

function updateStatus() {
  // Hiển thị lượt đi hoặc kết quả cuối cùng theo chế độ đang chơi.
  if (finished) $('#status').textContent = resultText || 'Game over';
  else if (paused) $('#status').textContent = 'Clock paused';
  else if (mode === 'online') $('#status').textContent = (game.turn() === myColor ? 'Your turn' : "Friend's turn") + (game.isCheck() ? ' · Check!' : '');
  else if (mode === 'bot' && game.turn() === 'b') $('#status').textContent = 'Stockfish is thinking…';
  else $('#status').textContent = `${game.turn() === 'w' ? 'White' : 'Black'} ${game.isCheck() ? 'is in check' : 'to move'}`;
  if (finished) showResult();
}

async function selectSquare(square) {
  // Xử lý chọn quân, chọn ô đích và phong cấp; chỉ cho phép đi đúng lượt.
  if (finished || paused || pendingMove || (mode === 'bot' && game.turn() === 'b') || (mode === 'online' && game.turn() !== myColor)) return;
  const piece = game.get(square);
  if (selected) {
    const legal = game.moves({square:selected,verbose:true}).filter(m => m.to === square);
    if (legal.length) {
      let promotion = undefined;
      if (legal[0].promotion) {
        const dialog = $('#promotion-dialog'); dialog.returnValue=''; dialog.showModal();
        promotion = await new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue), {once:true}));
        if (!promotion) return;
      }
      const move = {from:selected,to:square,promotion}; selected = null;
      if (mode === 'online' && !isHost) { pendingMove = true; sendPeer({type:'move',move}); updateStatus(); render(); }
      else { commitMove(move); if (mode === 'online') sendState(); }
      return;
    }
  }
  selected = piece && piece.color === game.turn() ? square : null;
  render();
}

function moveQuality(loss, best, sacrifice) {
  // Xếp loại nước đi theo điểm bị mất và dấu hiệu hy sinh gần đúng.
  if (best && sacrifice && loss <= 30) return '!!';
  if (loss <= 20) return '!';
  if (loss <= 60) return '!?';
  if (loss <= 120) return '?!';
  if (loss <= 250) return '?';
  return '??';
}

function commitMove(move) {
  // Thực hiện nước hợp lệ, ghi lịch sử và yêu cầu Stockfish phân tích trong nền.
  if (!move || typeof move.from !== 'string' || typeof move.to !== 'string') return false;
  updateClock();
  if (finished) return false;
  const before = game.fen();
  const moving = game.get(move.from);
  const captured = game.get(move.to);
  let played;
  try { played = game.move(move); } catch { return false; }
  if (!played) return false;
  updatePositionCount();
  const index = records.length;
  const record = {from:played.from,to:played.to,promotion:played.promotion,san:played.san,mark:analysisEnabled ? '…' : ''};
  records.push(record);
  started = true; pendingMove = false; selected = null; lastTick = performance.now();
  resultText = gameResult(); finished = Boolean(resultText);
  const after = game.fen(), expected = generation;
  if (analysisEnabled && engine) {
    const sacrifice = moving && !['p','k'].includes(moving.type) && game.isAttacked(move.to, game.turn()) && (!captured || values[moving.type] > values[captured.type]);
    const priorTask = engine.analyze(before);
    const afterTask = finished ? Promise.resolve({score:game.isCheckmate() ? (game.turn()==='w'?-100000:100000) : 0}) : engine.analyze(after);
    Promise.all([priorTask, afterTask]).then(([prior, next]) => {
      if (expected !== generation || records[index] !== record || !analysisEnabled) return;
      const side = moving.color === 'w' ? 1 : -1;
      const loss = Math.max(0, side*(prior.score-next.score));
      const uci = move.from + move.to + (move.promotion || '');
      record.mark = moveQuality(loss, prior.move === uci, sacrifice);
      render();
    }).catch(() => {});
  }
  updateStatus(); render();
  if (!finished) {
    if (mode === 'bot' && game.turn() === 'b') requestBot();
    analyzePosition();
  } else {
    $('#best-move').textContent = 'Best move: Game over';
  }
  return true;
}

function analyzePosition() {
  // Phân tích thế cờ hiện tại và chỉ hiển thị kết quả còn khớp với bàn cờ.
  if (!analysisEnabled || !engine || finished) return;
  const fen = game.fen(), expected = generation;
  $('#evaluation').textContent = 'Analyzing…';
  $('#best-move').textContent = 'Best move: Analyzing…';
  engine.analyze(fen).then(({score, move}) => {
    if (!analysisEnabled || expected !== generation || game.fen() !== fen || finished) return;
    $('#evaluation').textContent = Math.abs(score) >= 90000 ? `Mate · ${score > 0 ? 'White' : 'Black'}` : `${score >= 0 ? '+' : ''}${(score/100).toFixed(2)}`;
    let best = '—';
    if (move) {
      try { best = new Chess(fen).move({from:move.slice(0,2),to:move.slice(2,4),promotion:move[4]}).san; } catch { best = '—'; }
    }
    $('#best-move').textContent = `Best move: ${best}`;
    const share = 100 / (1 + Math.exp(-Math.max(-2000, Math.min(2000,score))/400));
    $('#evaluation-white').style.height = `${share}%`;
    $('#evaluation-white').style.bottom = flipped ? 'auto' : '0';
    $('#evaluation-white').style.top = flipped ? '0' : 'auto';
  }).catch(() => {});
}

function requestBot() {
  // Mỗi mức thỉnh thoảng chọn nước ngẫu nhiên, còn lại dùng Stockfish.
  if (!engine) { $('#status').textContent = 'Stockfish unavailable'; return; }
  const expected = generation, fen = game.fen();
  pendingMove = true;
  const imperfectMove = chooseImperfectMove(game, difficulty);
  const choice = imperfectMove ? Promise.resolve({move:imperfectMove}) : engine.analyze(fen, levels[difficulty], true);
  choice.then(({move}) => {
    if (expected !== generation || mode !== 'bot' || game.fen() !== fen || finished) return;
    if (paused) { deferredBot = {expected, fen, move}; return; }
    pendingMove = false;
    if (move) commitMove({from:move.slice(0,2),to:move.slice(2,4),promotion:move[4]});
  }).catch(() => { pendingMove = false; $('#status').textContent = 'Stockfish unavailable'; });
}

function insufficientFor(side) {
  // Kiểm tra đơn giản bên thắng giờ có đủ quân để có thể chiếu hết hay không.
  const own=[], opponent=[];
  game.board().forEach(row => row.forEach(piece => { if (piece) (piece.color===side?own:opponent).push(piece); }));
  if (own.every(piece => piece.type === 'k')) return true;
  return own.length === 2 && own.some(piece => ['b','n'].includes(piece.type)) && opponent.every(piece => piece.type === 'k');
}

function updateClock() {
  // Trừ thời gian bên đang đi; chủ phòng quyết định kết quả hết giờ khi chơi online.
  const now = performance.now();
  if (started && !paused && !finished) {
    const turn = game.turn();
    clock[turn] = Math.max(0, clock[turn] - (now-lastTick)/1000);
    if (clock[turn] <= 0 && (mode !== 'online' || isHost)) {
      const winner = turn === 'w' ? 'b' : 'w';
      resultText = insufficientFor(winner) ? 'Time out · Draw (insufficient material)' : `Time out · ${winner==='w'?'White':'Black'} wins`;
      finished = true; pendingMove = false; updateStatus();
      if (mode === 'online') sendState();
    }
  }
  lastTick = now;
  const top=flipped?'w':'b', bottom=flipped?'b':'w';
  renderClock(top,$('#top-clock')); renderClock(bottom,$('#bottom-clock'));
}

function claimDraw() {
  // Gửi yêu cầu hòa hoặc kết thúc ván nếu đủ điều kiện theo luật.
  if (finished || paused) return;
  if (mode === 'online' && game.turn() !== myColor) return;
  if (mode === 'online' && !isHost) { sendPeer({type:'claim_draw'}); return; }
  if (!canClaimDraw()) { $('#status').textContent = 'A draw cannot be claimed yet.'; return; }
  resultText = 'Draw claimed'; finished = true; pendingMove = false; updateStatus(); render();
  if (mode === 'online') sendState();
}

function sendPeer(message) {
  // Gửi một thông điệp tới bạn chơi qua kết nối WebRTC đang mở.
  if (connection?.open) connection.send(message);
}

function sendState() {
  // Chủ phòng gửi lịch sử, đồng hồ và kết quả để đồng bộ bàn cờ của khách.
  if (!isHost) return;
  sendPeer({type:'state',moves:records.map(r=>({from:r.from,to:r.to,promotion:r.promotion})),clock,started,finished,result:resultText});
}

function applyState(message) {
  // Khách kiểm tra và áp dụng các nước chủ phòng đã xác nhận.
  if (!Array.isArray(message.moves) || message.moves.length < records.length) return;
  const current = records.map(r=>`${r.from}${r.to}${r.promotion||''}`);
  if (!current.every((move,i)=>move===`${message.moves[i].from}${message.moves[i].to}${message.moves[i].promotion||''}`)) {
    finished=true; resultText='Room is out of sync. Please start a new room.'; updateStatus(); return;
  }
  for (const move of message.moves.slice(records.length)) {
    if (!commitMove(move)) { finished=true; resultText='Invalid room state.'; updateStatus(); return; }
  }
  if (message.clock && Number.isFinite(message.clock.w) && Number.isFinite(message.clock.b)) clock={w:Math.max(0,message.clock.w),b:Math.max(0,message.clock.b)};
  started=Boolean(message.started); finished=Boolean(message.finished); resultText=String(message.result||'');
  pendingMove=false; lastTick=performance.now(); updateStatus(); render();
}

function leaveRoom() {
  // Đóng kết nối, hủy mã phòng và trở lại phần tạo hoặc vào phòng.
  roomGeneration++;
  if (connection) connection.close();
  if (peer) peer.destroy();
  connection=null; peer=null; roomCode=''; guestReady=false; opponentName=''; isHost=false; pendingMove=false;
  $('#room-lobby').hidden=true; $('#room-form').hidden=false;
  $('#room-error').textContent=''; $('#join-room').disabled=false; $('#create-room').disabled=false;
}

function showLobby() {
  // Hiển thị mã phòng, vai trò và trạng thái sẵn sàng của người tham gia.
  $('#room-form').hidden=true; $('#room-lobby').hidden=false;
  $('#invite-code').textContent=roomCode;
  $('#copy-invite').hidden=!isHost;
  $('#lobby-time').textContent=`Time control: ${roomMinutes} min per player`;
  $('#lobby-host').textContent=`●  ${isHost ? playerName : opponentName || 'Host'} · White`;
  $('#lobby-guest').textContent=connection?.open ? `●  ${isHost ? opponentName || 'Friend' : playerName} · Black · ${guestReady?'Ready':'Not ready'}` : '○  Waiting for a friend…';
  $('#lobby-status').textContent=isHost ? (guestReady ? 'Your friend is ready. Start when you are.' : connection?.open ? 'Waiting for your friend to get ready…' : 'Share the room code with your friend.') : (guestReady ? 'Waiting for the host to start…' : 'Let the host know when you are ready.');
  $('#lobby-action').textContent=isHost ? 'Start game' : guestReady ? 'Cancel ready' : 'Ready';
  $('#lobby-action').disabled=isHost ? !connection?.open || !guestReady : !connection?.open;
}

function newRoomCode() {
  // Tạo mã phòng ngắn bằng bộ sinh ngẫu nhiên của trình duyệt.
  const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789', bytes=crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map(value=>alphabet[value%alphabet.length]).join('');
}

function startConnection(kind) {
  // Tạo phòng hoặc tìm chủ phòng bằng dịch vụ báo hiệu PeerJS.
  if (typeof Peer === 'undefined') { $('#room-error').textContent='Online service could not be loaded.'; return; }
  const code = kind==='create' ? newRoomCode() : $('#room-code').value.trim().toUpperCase();
  if (!/^[A-Z2-9]{8}$/.test(code)) { $('#room-error').textContent='Enter the 8-character room code.'; return; }
  leaveRoom(); isHost=kind==='create'; roomCode=code; myColor=isHost?'w':'b';
  const expected=roomGeneration;
  $('#room-code').value=code; $('#room-error').textContent='Connecting…';
  $('#join-room').disabled=true; $('#create-room').disabled=true;
  try { peer = isHost ? new Peer(`chess-room-${code}`) : new Peer(); }
  catch { leaveRoom(); $('#room-error').textContent='Could not start online connection.'; return; }
  peer.on('open', () => {
    if (expected!==roomGeneration) return;
    if (isHost) showLobby();
    else attachConnection(peer.connect(`chess-room-${code}`, {reliable:true,serialization:'json'}), expected);
  });
  peer.on('connection', (incoming) => {
    if (expected!==roomGeneration || connection) { incoming.close(); return; }
    attachConnection(incoming, expected);
  });
  peer.on('error', (error) => {
    if (expected!==roomGeneration) return;
    const text=error.type==='peer-unavailable' ? 'Room not found. Check the code and try again.' : 'Could not connect. Check your internet connection and try again.';
    if (screens.game.hidden) { leaveRoom(); $('#room-error').textContent=text; }
    else { finished=true; resultText=text; updateStatus(); }
  });
}

function attachConnection(channel, expected) {
  // Nhận kết nối bạn bè và xử lý tin nhắn, rời phòng hoặc mất mạng.
  connection=channel;
  channel.on('open', () => {
    if (expected!==roomGeneration) return;
    guestReady=false;
    if (!isHost) sendPeer({type:'hello',name:playerName});
    showLobby();
    if (isHost) sendPeer({type:'lobby',minutes:roomMinutes,ready:false,name:playerName});
  });
  channel.on('data', (message) => {
    if (expected!==roomGeneration || !message || typeof message!=='object') return;
    if (message.type==='hello' && isHost) { opponentName=typeof message.name==='string' ? message.name.trim().slice(0,32) : ''; showLobby(); sendPeer({type:'lobby',minutes:roomMinutes,ready:guestReady,name:playerName}); }
    else if (message.type==='lobby' && !isHost) { roomMinutes=message.minutes; guestReady=Boolean(message.ready); opponentName=typeof message.name==='string' ? message.name.trim().slice(0,32) : opponentName; showLobby(); }
    else if (message.type==='ready' && isHost && screens.game.hidden) { guestReady=Boolean(message.ready); showLobby(); sendPeer({type:'lobby',minutes:roomMinutes,ready:guestReady,name:playerName}); }
    else if (message.type==='start' && !isHost) { roomMinutes=message.minutes; startGame('online',roomMinutes*60); }
    else if (message.type==='move' && isHost && mode==='online' && game.turn()==='b' && !finished) { if (commitMove(message.move)) sendState(); else sendPeer({type:'notice',text:'Move not accepted.'}); }
    else if (message.type==='claim_draw' && isHost && mode==='online' && game.turn()==='b' && !finished) { if (canClaimDraw()) { finished=true; resultText='Draw claimed'; updateStatus(); render(); sendState(); } else sendPeer({type:'notice',text:'A draw cannot be claimed yet.'}); }
    else if (message.type==='state' && !isHost && mode==='online') applyState(message);
    else if (message.type==='notice') { pendingMove=false; $('#status').textContent=String(message.text||''); }
  });
  channel.on('close', () => {
    if (expected!==roomGeneration) return;
    connection=null; guestReady=false; opponentName=''; pendingMove=false;
    if (!screens.game.hidden && mode==='online') { finished=true; resultText='Your friend disconnected.'; updateStatus(); render(); }
    else if (isHost) showLobby();
    else { leaveRoom(); $('#room-error').textContent='The host left the room.'; }
  });
  channel.on('error', () => { if (expected===roomGeneration) $('#room-error').textContent='Connection lost. Please try again.'; });
}

function returnHome() {
  // Rời phòng nếu có, dừng ván hiện tại và trở về màn hình chính.
  generation++; started=false; paused=false; finished=true; deferredBot=null;
  leaveRoom(); mode='local'; menuPinned=false; setMenuOpen(false); showScreen('home');
}

function setMenuOpen(open) {
  // Hiện hoặc thu ba lựa chọn Play và loại chúng khỏi thứ tự bàn phím khi ẩn.
  $('#play-menu').classList.toggle('open', open);
  $('#play-toggle').setAttribute('aria-expanded', String(open));
  $('#mode-options').inert = !open;
}

function setDifficulty(level) {
  // Lưu độ khó bot và làm nổi nút đang chọn.
  difficulty=level;
  $$('#difficulty button').forEach(button => button.classList.toggle('selected', button.dataset.level===level));
}

function selectRoomTime(minutes) {
  // Đổi thời gian phòng và cập nhật nút được đánh dấu.
  roomMinutes=minutes;
  $$('#room-time button').forEach(button => button.classList.toggle('selected', Number(button.dataset.minutes)===minutes));
}

function toggleAnalysis() {
  // Bật hoặc tắt gợi ý mà không làm dừng engine đang chơi với người dùng.
  analysisEnabled=!analysisEnabled;
  $('#analysis-toggle').textContent=analysisEnabled?'Turn off':'Turn on';
  if (analysisEnabled) analyzePosition();
  else {
    records.forEach(record=>{if(record.mark==='…') record.mark='';});
    $('#evaluation').textContent='Analysis is off'; $('#best-move').textContent='Stockfish is off';
    $('#evaluation-white').style.height='50%'; render();
  }
}

function togglePause() {
  // Tạm dừng hoặc tiếp tục ván trên máy, kể cả khi bot đã tính xong.
  if (finished || mode==='online') return;
  updateClock(); if (finished) return;
  paused=!paused; lastTick=performance.now(); $('#pause').textContent=paused?'Resume':'Pause';
  if (!paused && deferredBot) {
    const task=deferredBot; deferredBot=null;
    if (task.expected===generation && mode==='bot' && task.fen===game.fen() && task.move) {
      pendingMove=false; commitMove({from:task.move.slice(0,2),to:task.move.slice(2,4),promotion:task.move[4]});
    }
  }
  updateStatus(); render();
}

function initialize() {
  // Nối các nút giao diện với chế độ chơi, phòng, đồng hồ và phân tích.
  $('#name-form').addEventListener('submit', setName);
  $('#name-dialog').addEventListener('cancel', event=>event.preventDefault());
  $('#change-name').addEventListener('click', openName);
  $('#play-toggle').addEventListener('pointerenter', () => { clearTimeout(hoverTimer); if (!menuPinned) setMenuOpen(true); });
  $('#play-menu').addEventListener('pointerleave', () => { clearTimeout(hoverTimer); hoverTimer=setTimeout(()=>{if(!menuPinned) setMenuOpen(false);},120); });
  $('#play-menu').addEventListener('pointerenter', () => clearTimeout(hoverTimer));
  $('#play-toggle').addEventListener('click', () => { menuPinned=!menuPinned; setMenuOpen(menuPinned); });
  $$('#difficulty button').forEach(button=>button.addEventListener('click',()=>setDifficulty(button.dataset.level)));
  $('#local-mode').addEventListener('click',()=>startGame('local'));
  $('#bot-mode').addEventListener('click',()=>startGame('bot'));
  $('#online-mode').addEventListener('click',()=>{ leaveRoom(); showScreen('friends'); });
  $$('[data-home]').forEach(button=>button.addEventListener('click',returnHome));
  $$('#room-time button').forEach(button=>button.addEventListener('click',()=>selectRoomTime(Number(button.dataset.minutes))));
  $('#create-room').addEventListener('click',()=>startConnection('create'));
  $('#join-room').addEventListener('click',()=>startConnection('join'));
  $('#room-code').addEventListener('keydown',event=>{if(event.key==='Enter') startConnection('join');});
  $('#leave-room').addEventListener('click',leaveRoom);
  $('#lobby-action').addEventListener('click',()=>{
    if (isHost) {
      if (!guestReady || !connection?.open) return;
      sendPeer({type:'start',minutes:roomMinutes}); startGame('online',roomMinutes*60);
    } else { guestReady=!guestReady; sendPeer({type:'ready',ready:guestReady}); showLobby(); }
  });
  $('#copy-invite').addEventListener('click',async()=>{
    // Chỉ sao chép mã phòng để người khác dán vào ô Join a room.
    try { await navigator.clipboard.writeText(roomCode); $('#lobby-status').textContent='Room code copied. Send it to your friend.'; }
    catch { window.prompt('Copy this room code:',roomCode); }
  });
  $('#analysis-toggle').addEventListener('click',toggleAnalysis);
  $('#new-game').addEventListener('click',()=>{if(mode!=='online') resetBoard(Number($('#game-time').value));});
  $('#pause').addEventListener('click',togglePause);
  $('#flip').addEventListener('click',()=>{flipped=!flipped; $('#evaluation-white').style.bottom=flipped?'auto':'0'; $('#evaluation-white').style.top=flipped?'0':'auto'; render();});
  $('#claim-draw').addEventListener('click',claimDraw);
  $('#result-board').addEventListener('click',()=>$('#result-dialog').close());
  $('#result-home').addEventListener('click',()=>{ $('#result-dialog').close(); returnHome(); });
  $('#result-again').addEventListener('click',()=>{ $('#result-dialog').close(); resetBoard(Number($('#game-time').value)); });
  window.addEventListener('storage', event=>{if(event.key===`chess.stats.v1:${playerName}`) loadStats();});
  window.addEventListener('beforeunload',()=>{if(connection) connection.close(); if(peer) peer.destroy();});
  setMenuOpen(false); readName(); setInterval(updateClock,100);
  const invited=new URL(location.href).searchParams.get('room');
  if (invited && /^[A-Z2-9]{8}$/i.test(invited)) { $('#room-code').value=invited.toUpperCase(); showScreen('friends'); }
}

initialize();
