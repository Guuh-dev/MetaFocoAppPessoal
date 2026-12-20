import { useEffect, useRef, useState } from 'react';

function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type?.toLowerCase() || 'text';
    return !['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'file'].includes(type);
  }
  return (el as HTMLElement).isContentEditable === true;
}

/**
 * Detects whether a virtual mobile keyboard is open by tracking baseline
 * viewport height changes (`visualViewport` / `window.innerHeight` under adjustResize)
 * combined with editable field focus.
 */
export function useKeyboardOpen(): boolean {
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const baselineHeightRef = useRef<number>(
    typeof window !== 'undefined'
      ? Math.max(window.innerHeight || 0, window.visualViewport?.height || 0)
      : 0,
  );


  useEffect(() => {
    if (typeof window === 'undefined') return;

    const measure = () => {
      const vvHeight = window.visualViewport?.height ?? window.innerHeight;
      const winHeight = window.innerHeight;
      const currentHeight = Math.min(vvHeight, winHeight);
      const maxObserved = Math.max(vvHeight, winHeight);

      if (maxObserved > baselineHeightRef.current) {
        baselineHeightRef.current = maxObserved;
      }

      const activeIsEditable = isEditableElement(document.activeElement);
      const heightDrop = baselineHeightRef.current - currentHeight;

      if (!activeIsEditable && heightDrop < 60) {
        baselineHeightRef.current = Math.max(baselineHeightRef.current, maxObserved);
      }

      const isOpen = heightDrop > 140 || (activeIsEditable && heightDrop > 80);
      setKeyboardOpen(isOpen);
    };

    let pendingFrame: number | null = null;
    let settleTimer: number | null = null;
    const scheduleMeasure = () => {
      if (pendingFrame !== null) return;
      pendingFrame = window.requestAnimationFrame(() => {
        pendingFrame = null;
        measure();
      });
    };
    const measureDuringChange = () => {
      scheduleMeasure();
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(scheduleMeasure, 240);
    };
    const handleOrientation = () => {
      baselineHeightRef.current = Math.max(
        window.innerHeight || 0,
        window.visualViewport?.height || 0,
      );
      measureDuringChange();
    };

    const vv = window.visualViewport;
    vv?.addEventListener('resize', scheduleMeasure);
    window.addEventListener('resize', scheduleMeasure);
    window.addEventListener('orientationchange', handleOrientation);
    document.addEventListener('focusin', measureDuringChange);
    document.addEventListener('focusout', measureDuringChange);

    return () => {
      if (pendingFrame !== null) window.cancelAnimationFrame(pendingFrame);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      vv?.removeEventListener('resize', scheduleMeasure);
      window.removeEventListener('resize', scheduleMeasure);
      window.removeEventListener('orientationchange', handleOrientation);
      document.removeEventListener('focusin', measureDuringChange);
      document.removeEventListener('focusout', measureDuringChange);
    };
  }, []);

  return keyboardOpen;
}
