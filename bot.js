export function chooseEasyMove(board, random = Math.random) {
  // Phần lớn lượt Easy chọn ngẫu nhiên trong các nước hợp lệ để bot dễ mắc lỗi.
  const moves = board.moves({verbose:true});
  if (!moves.length || random() >= 0.85) return null;
  const move = moves[Math.floor(random() * moves.length)];
  return move.from + move.to + (move.promotion || '');
}
