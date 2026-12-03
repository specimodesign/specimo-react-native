// DSGN-316: specimoId builds the id Specimo reads back as a component (and variant) on import and in parity checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { specimoId } from '../src/identity.js';

test('specimoId: component, optional variant, optional id of the element itself', () => {
  assert.equal(specimoId('button'), '@button');
  assert.equal(specimoId('button', 'primary'), '@button:primary');
  assert.equal(specimoId('button', 'primary', 'submit'), 'submit@button:primary');
  assert.equal(specimoId('event-card', undefined, 'event-12'), 'event-12@event-card');
  assert.equal(specimoId('button', null, null), '@button');
});

test('specimoId: keys are lowercase letters, digits and dashes — anything else throws at once', () => {
  assert.throws(() => specimoId('Button'), /component/);
  assert.throws(() => specimoId('button', 'Primary'), /variant/);
  assert.throws(() => specimoId(''), /component/);
  assert.throws(() => specimoId('button', 'pri mary'), /variant/);
});
