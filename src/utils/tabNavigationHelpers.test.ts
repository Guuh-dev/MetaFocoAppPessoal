import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SLIDING_PILL_LEADING_SPRING,
  SLIDING_PILL_TRAILING_SPRING,
  TAB_TRANSITION_TIMING,
} from '../components/MotionPrimitives';
import {
  BOTTOM_NAV_TAB_ORDER,
  buildTabTransitionMotionProps,
  computeSlidingPillBounds,
  getBottomNavTabIndex,
  resolvePillEdgeTransitions,
  resolveTabDirection,
} from './tabNavigationHelpers';

test('BOTTOM_NAV_TAB_ORDER and resolveTabDirection preserve horizontal tab order', () => {
  assert.deepEqual(BOTTOM_NAV_TAB_ORDER, ['home', 'chat', 'rpg', 'week', 'insights']);
  assert.equal(getBottomNavTabIndex('home'), 0);
  assert.equal(getBottomNavTabIndex('insights'), 4);
  assert.equal(resolveTabDirection('home', 'rpg'), 1);
  assert.equal(resolveTabDirection('week', 'home'), -1);
  assert.equal(resolveTabDirection('rpg', 'rpg'), 0);
});

test('computeSlidingPillBounds produces resting 69px slot width for a 345px 5-tab track', () => {
  const home = computeSlidingPillBounds({ trackWidth: 345, tabCount: 5, activeIndex: 0 });
  assert.deepEqual(home, { left: 0, right: 276, width: 69 });

  const rpg = computeSlidingPillBounds({ trackWidth: 345, tabCount: 5, activeIndex: 2 });
  assert.deepEqual(rpg, { left: 138, right: 138, width: 69 });

  const insights = computeSlidingPillBounds({ trackWidth: 345, tabCount: 5, activeIndex: 4 });
  assert.deepEqual(insights, { left: 276, right: 0, width: 69 });

  // Mid-flight stretch check on a 1-slot hop (0 -> 1): leading edge ~87% settled, trailing edge ~62% settled => ~86px
  const chat = computeSlidingPillBounds({ trackWidth: 345, tabCount: 5, activeIndex: 1 });
  const leadingRightInFlight = home.right - (home.right - chat.right) * 0.87;
  const trailingLeftInFlight = home.left + (chat.left - home.left) * 0.62;
  const inFlightWidth = 345 - trailingLeftInFlight - leadingRightInFlight;
  assert.ok(inFlightWidth > 80 && inFlightWidth < 95, `Expected stretched mid-flight width ~86px, got ${inFlightWidth}`);
});

test('resolvePillEdgeTransitions assigns leading vs trailing springs by direction and respects reduced motion', () => {
  const rightMove = resolvePillEdgeTransitions({ direction: 1, prefersReducedMotion: false });
  assert.equal(rightMove.right, SLIDING_PILL_LEADING_SPRING);
  assert.equal(rightMove.left, SLIDING_PILL_TRAILING_SPRING);

  const leftMove = resolvePillEdgeTransitions({ direction: -1, prefersReducedMotion: false });
  assert.equal(leftMove.left, SLIDING_PILL_LEADING_SPRING);
  assert.equal(leftMove.right, SLIDING_PILL_TRAILING_SPRING);

  // Leading spring has higher angular frequency (omega ~ 19) and lighter damping (zeta ~ 0.55)
  const omegaLead = Math.sqrt(SLIDING_PILL_LEADING_SPRING.stiffness);
  const zetaLead = SLIDING_PILL_LEADING_SPRING.damping / (2 * omegaLead);
  const omegaTrail = Math.sqrt(SLIDING_PILL_TRAILING_SPRING.stiffness);
  const zetaTrail = SLIDING_PILL_TRAILING_SPRING.damping / (2 * omegaTrail);
  assert.ok(Math.abs(omegaLead - 19) < 0.2);
  assert.ok(Math.abs(zetaLead - 0.55) < 0.03);
  assert.ok(Math.abs(omegaTrail - 11) < 0.2);
  assert.ok(Math.abs(zetaTrail - 0.72) < 0.03);

  const reduced = resolvePillEdgeTransitions({ direction: 1, prefersReducedMotion: true });
  assert.deepEqual(reduced, { left: { duration: 0.01 }, right: { duration: 0.01 } });

  const resizeOnly = resolvePillEdgeTransitions({ direction: 0, prefersReducedMotion: false });
  assert.deepEqual(resizeOnly, { left: { duration: 0 }, right: { duration: 0 } });
});

test('buildTabTransitionMotionProps emits 200-300ms directional fade and respects reduced motion & chat', () => {
  assert.ok(TAB_TRANSITION_TIMING.durationMs >= 200 && TAB_TRANSITION_TIMING.durationMs <= 300);

  const forward = buildTabTransitionMotionProps({
    direction: 1,
    isChat: false,
    prefersReducedMotion: false,
  });
  assert.equal(forward.initial.opacity, 0);
  assert.equal(forward.initial.x, 6);
  assert.equal(forward.animate.x, 0);
  assert.equal(forward.transition.duration, 0.2);

  const backward = buildTabTransitionMotionProps({
    direction: -1,
    isChat: false,
    prefersReducedMotion: false,
  });
  assert.equal(backward.initial.x, -6);

  const chatProps = buildTabTransitionMotionProps({
    direction: 1,
    isChat: true,
    prefersReducedMotion: false,
  });
  assert.equal(chatProps.initial.x, undefined);

  const reduced = buildTabTransitionMotionProps({
    direction: 1,
    isChat: false,
    prefersReducedMotion: true,
  });
  assert.equal(reduced.initial.x, undefined);
});
