import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../vendor/chess.js';
import { chooseEasyMove } from '../bot.js';

test('easy mode chooses a legal random move on most turns', () => {
  const board = new Chess();
  board.move('e4');
  const legal = board.moves({verbose:true}).map(move => move.from + move.to + (move.promotion || ''));
  for (const value of [0, 0.25, 0.5, 0.849]) {
    const values = [value, 0.75];
    assert.ok(legal.includes(chooseEasyMove(board, () => values.shift())));
  }
});

test('easy mode sometimes lets Stockfish choose and handles no legal moves', () => {
  assert.equal(chooseEasyMove(new Chess(), () => 0.9), null);
  const mate = new Chess('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
  assert.equal(chooseEasyMove(mate, () => 0), null);
});
