import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../vendor/chess.js';
import { chooseImperfectMove } from '../bot.js';

test('each level chooses legal moves when it makes a mistake', () => {
  const board = new Chess();
  board.move('e4');
  const legal = board.moves({verbose:true}).map(move => move.from + move.to + (move.promotion || ''));
  for (const difficulty of ['Easy', 'Medium', 'Hard']) {
    const values = [0.05, 0.75];
    assert.ok(legal.includes(chooseImperfectMove(board, difficulty, () => values.shift())));
  }
});

test('mistake frequency falls from easy to medium to hard', () => {
  const board = new Chess();
  const random = value => { const values = [value, 0.2]; return () => values.shift(); };
  assert.ok(chooseImperfectMove(board, 'Easy', random(0.6)));
  assert.equal(chooseImperfectMove(board, 'Medium', random(0.6)), null);
  assert.ok(chooseImperfectMove(board, 'Medium', random(0.15)));
  assert.equal(chooseImperfectMove(board, 'Hard', random(0.15)), null);
  assert.equal(chooseImperfectMove(board, 'Medium', random(0.2)), null);
  assert.equal(chooseImperfectMove(board, 'Easy', random(0.9)), null);
});

test('a finished game has no bot move', () => {
  const mate = new Chess('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
  assert.equal(chooseImperfectMove(mate, 'Easy', () => 0), null);
});
