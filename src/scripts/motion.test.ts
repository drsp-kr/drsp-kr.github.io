// Run with `npm test` (node:test; Node strips the types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ease, entranceEnd, frame, hideable, markWhen, resettable, scrubSpan, toMs } from './motion.ts';

test('markWhen: a fragment holds, a reload or return waits for the restored position', () => {
  assert.equal(markWhen('#writing', 'navigate'), 'never');
  assert.equal(markWhen('#writing', 'reload'), 'never', 'a fragment wins over a reload');
  assert.equal(markWhen('', 'reload'), 'settled');
  assert.equal(markWhen('', 'back_forward'), 'settled');
  assert.equal(markWhen('', 'navigate'), 'now');
  assert.equal(markWhen('', 'prerender'), 'now');
  assert.equal(markWhen('', undefined), 'now', 'no Navigation Timing: a first visit');
});

test('hideable: only what starts below the window', () => {
  assert.equal(hideable(900, 800), true);
  assert.equal(hideable(800, 800), false, 'the top edge at the fold is visible');
  assert.equal(hideable(10, 800), false);
  assert.equal(hideable(-2400, 800), false, 'above the window after a restored scroll');
});

test('scrubSpan keeps maxSpan when room remains, and shortens near the foot of the page', () => {
  assert.equal(scrubSpan(1200, 5000, 240), 240);
  assert.equal(scrubSpan(9793, 10000, 240), 203, 'last row with 207px to the bottom of the page');
  assert.equal(scrubSpan(1448, 1450, 240), 1, 'clamped to at least 1px');
});

test('resettable: figures that are or were on screen keep their values', () => {
  assert.equal(resettable(true, false, 'now'), true);
  assert.equal(resettable(false, true, 'now'), true, 'first visit, nothing painted yet');
  assert.equal(resettable(false, false, 'now'), false);
  assert.equal(resettable(true, false, 'settled'), true, 'below the restored position');
  assert.equal(resettable(false, true, 'settled'), false, 'painted before load: never reset');
  assert.equal(resettable(true, true, 'never'), false);
});

test('toMs reads duration tokens in ms or s', () => {
  assert.equal(toMs('900ms'), 900);
  assert.equal(toMs(' .9s'), 900);
  assert.equal(toMs('1.5s'), 1500);
  assert.equal(toMs(''), 0);
});

test('ease is 0 at 0 and 1 at 1, clamped, and never falls', () => {
  assert.equal(ease(0), 0);
  assert.equal(ease(1), 1);
  assert.equal(ease(-0.5), 0);
  assert.equal(ease(2), 1);
  let last = 0;
  for (let i = 1; i <= 100; i++) {
    const v = ease(i / 100);
    assert.ok(v >= last && v <= 1);
    last = v;
  }
  assert.ok(ease(0.5) > 0.5, 'ease-out: past halfway at half time');
});

test('the last frame is the final string exactly', () => {
  for (const s of ['450', '70%', '19', '20', '0', '007']) {
    assert.equal(frame(s, 1), s);
    assert.equal(frame(s, 1.5), s);
  }
});

test('frames start at zero and keep the % attached', () => {
  assert.equal(frame('450', 0), '0');
  assert.equal(frame('70%', 0), '0%');
  assert.equal(frame('70%', -1), '0%');
  for (let i = 0; i <= 60; i++) assert.match(frame('70%', i / 60)!, /^\d+%$/);
});

test('frames are whole numbers that never pass the final value', () => {
  for (const s of ['450', '19', '20']) {
    let last = -1;
    for (let i = 0; i <= 90; i++) {
      const t = frame(s, i / 90)!;
      assert.match(t, /^\d+$/);
      const n = Number(t);
      assert.ok(n >= last && n <= Number(s));
      last = n;
    }
  }
});

test('text that is not a whole number is left alone', () => {
  assert.equal(frame('3.5', 0.5), null);
  assert.equal(frame('1,200', 0.5), null);
  assert.equal(frame('', 0.5), null);
  assert.equal(frame('n/a', 0.5), null);
});

test('the count waits for the masthead entrance and ignores scroll-linked animations', () => {
  const a = (animationName: string | undefined, startTime: unknown, endTime: unknown) => ({ animationName, startTime, endTime });
  assert.equal(entranceEnd([]), 0);
  assert.equal(entranceEnd([a('mast-rise', 100, 850), a('mast-word', 100, 690), a('other', 0, 5000), a(undefined, 0, 9000)]), 950);
  // on the home page the hero's depth runs on a view timeline: its times are percentages, not milliseconds
  const percent = { value: 0, unit: 'percent' };
  assert.equal(entranceEnd([a('mast-depth-photo', percent, { value: 100, unit: 'percent' }), a('mast-rise', 100, 850)]), 950);
  assert.equal(entranceEnd([a('mast-rise', null, 850)]), 0);
});
