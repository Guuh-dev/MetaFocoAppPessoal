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
  const blurTimerRef = useRef<number | null>(null);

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

    const handleFocusIn = () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
      window.setTimeout(measure, 90);
      window.setTimeout(measure, 240);
    };

    const handleFocusOut = () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
      }
      blurTimerRef.current = window.setTimeout(() => {
        blurTimerRef.current = null;
        if (!isEditableElement(document.activeElement)) {
          measure();
        }
      }, 90);
    };

    const handleOrientation = () => {
      baselineHeightRef.current = Math.max(
        window.innerHeight || 0,
        window.visualViewport?.height || 0,
      );
      window.setTimeout(measure, 180);
    };

    const vv = window.visualViewport;
    vv?.addEventListener('resize', measure);
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', handleOrientation);
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);

    return () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
      }
      vv?.removeEventListener('resize', measure);
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', handleOrientation);
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
    };
  }, []);

  return keyboardOpen;
}
