const mistakeRates = {Easy:0.85, Medium:0.4, Hard:0.1};

export function chooseImperfectMove(board, difficulty, random = Math.random) {
  // Chọn nước hợp lệ ngẫu nhiên với tần suất giảm dần từ Easy đến Hard.
  if (random() >= (mistakeRates[difficulty] ?? 0)) return null;
  const moves = board.moves({verbose:true});
  if (!moves.length) return null;
  const move = moves[Math.floor(random() * moves.length)];
  return move.from + move.to + (move.promotion || '');
}
