import test from 'node:test';
import assert from 'node:assert/strict';
import {describeResult} from '../results.js';

test('bot and online outcomes use the player’s color', () => {
  assert.equal(describeResult('Checkmate · White wins','bot','w').kind, 'win');
  assert.equal(describeResult('Time out · Black wins','bot','w').kind, 'lose');
  assert.equal(describeResult('Checkmate · Black wins','online','b').title, 'YOU WIN');
  assert.equal(describeResult('Checkmate · White wins','online','b').title, 'YOU LOSE');
});

test('local play names the winning color and draws have no winner', () => {
  assert.equal(describeResult('Checkmate · Black wins','local','w').title, 'BLACK WINS');
  assert.equal(describeResult('Draw claimed','bot','w').title, 'DRAW');
  assert.equal(describeResult('Time out · Draw (insufficient material)','online','b').kind, 'draw');
});

test('connection errors are not counted as game results', () => {
  assert.equal(describeResult('Your friend disconnected.','online','w'), null);
  assert.equal(describeResult('Invalid room state.','online','w'), null);
});
