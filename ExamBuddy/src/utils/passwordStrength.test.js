import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getPasswordInfo } from './passwordStrength.js';

test('accepts a fully valid password', () => {
  assert.equal(getPasswordInfo('Str0ng!Pass').isStrong, true);
});

test('rejects passwords shorter than 8 characters', () => {
  assert.equal(getPasswordInfo('Ab1!xyz').isStrong, false);
  assert.equal(getPasswordInfo('Ab1!xyz').checks.minLength, false);
});

test('rejects passwords without an uppercase letter', () => {
  assert.equal(getPasswordInfo('str0ng!pass').checks.hasUpper, false);
});

test('rejects passwords without a lowercase letter', () => {
  assert.equal(getPasswordInfo('STR0NG!PASS').checks.hasLower, false);
});

test('rejects passwords without a number', () => {
  assert.equal(getPasswordInfo('Strong!Pass').checks.hasNumber, false);
});

test('rejects passwords without a symbol', () => {
  assert.equal(getPasswordInfo('Str0ngPass').checks.hasSymbol, false);
});

test('rejects passwords containing common words', () => {
  assert.equal(getPasswordInfo('Password1!').checks.noCommon, false);
  assert.equal(getPasswordInfo('PrepIQ2026!a').checks.noCommon, false);
});

test('rejects passwords containing whitespace', () => {
  assert.equal(getPasswordInfo('Str0ng !Pass').checks.noSpaces, false);
});

test('handles empty and missing passwords', () => {
  assert.equal(getPasswordInfo('').isStrong, false);
  assert.equal(getPasswordInfo(undefined).isStrong, false);
  assert.equal(getPasswordInfo(null).isStrong, false);
});
