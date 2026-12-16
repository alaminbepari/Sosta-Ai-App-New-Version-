import test from 'node:test';
import assert from 'node:assert/strict';
import { detectAutoWebResearch } from './autoWebIntent';

test('detectAutoWebResearch enables web research for URLs, live facts, and Banglish/Bangla queries', () => {
  assert.equal(detectAutoWebResearch('Summarize https://example.com/docs/getting-started'), true);
  assert.equal(detectAutoWebResearch('Search the web for TypeScript 5.8 release notes'), true);
  assert.equal(detectAutoWebResearch('What is the latest news about Gemini API?'), true);
  assert.equal(detectAutoWebResearch('What is the weather in Dhaka right now?'), true);
  assert.equal(detectAutoWebResearch('Bitcoin price today in USD'), true);
  assert.equal(detectAutoWebResearch('Best laptops released in 2026'), true);
  assert.equal(detectAutoWebResearch('ajker khobor bolo please'), true);
  assert.equal(detectAutoWebResearch('ekhon dollar rate koto taka?'), true);
  assert.equal(detectAutoWebResearch('আজকের খবর দেখাও'), true);
  assert.equal(detectAutoWebResearch('iphone dam koto ekhon?'), true);
  assert.equal(detectAutoWebResearch('gold price in bangladesh today'), true);
  assert.equal(detectAutoWebResearch('google kore bolo eta ki'), true);
  assert.equal(detectAutoWebResearch('নেট থেকে খুঁজে বের কর'), true);
});

test('detectAutoWebResearch keeps casual chat and general explanations off auto web research', () => {
  assert.equal(detectAutoWebResearch('hi'), false);
  assert.equal(detectAutoWebResearch('tmi kmn aco?'), false);
  assert.equal(detectAutoWebResearch('Explain how React hooks work in 5 points'), false);
  assert.equal(detectAutoWebResearch('Build a responsive Pomodoro timer in React'), false);
  assert.equal(detectAutoWebResearch('Write a short motivational story'), false);
  assert.equal(detectAutoWebResearch('Summarize this attached PDF in Bangla'), false);
});
