export function describeResult(message, mode, playerColor) {
  // Đổi kết quả ván thành thông báo theo màu của người chơi hoặc cả hai bên.
  const winner = /\bWhite wins\b/.test(message) ? 'w' : /\bBlack wins\b/.test(message) ? 'b' : null;
  if (/\bDraw\b/i.test(message) && !winner) return {kind:'draw',title:'DRAW',message};
  if (!winner) return null;
  if (mode === 'local') return {kind:'local',title:winner === 'w' ? 'WHITE WINS' : 'BLACK WINS',message};
  const side = mode === 'bot' ? 'w' : playerColor;
  if (side !== 'w' && side !== 'b') return null;
  const won = winner === side;
  return {kind:won?'win':'lose',title:won?'YOU WIN':'YOU LOSE',message};
}
