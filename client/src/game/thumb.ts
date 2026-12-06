// Touch input of the game screen. pointerdown and pointermove only, never
// click (dizajn section 8, item 1): the press acts on the frame it lands in.
// - A touch on the AIR button presses AIR, at once.
// - A drag that starts in the lower half of the screen (the thumb zone) steers:
//   only the horizontal movement counts, relative to where the thumb was; one
//   steering pointer at a time, so AIR can be pressed while steering.
// The game hands a function that says what a point (CSS px inside the element)
// starts; layout.ts decides that from the view coordinates.

export type TouchKind = 'air' | 'steer' | 'none';

export interface InputHandlers {
  classify(xCss: number, yCss: number): TouchKind;
  air(): void;
  drag(dxCss: number): void;
}

export function attachInput(el: HTMLElement, h: InputHandlers): () => void {
  let active: number | null = null;
  let lastX = 0;

  const down = (e: PointerEvent): void => {
    const rect = el.getBoundingClientRect();
    const kind = h.classify(e.clientX - rect.left, e.clientY - rect.top);
    if (kind === 'none') return;
    e.preventDefault();
    if (kind === 'air') {
      h.air();
      return;
    }
    if (active !== null) return;
    active = e.pointerId;
    lastX = e.clientX;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // capture is a nicety; moves inside the element still arrive
    }
  };
  const move = (e: PointerEvent): void => {
    if (e.pointerId !== active) return;
    const dx = e.clientX - lastX;
    lastX = e.clientX;
    if (dx !== 0) h.drag(dx);
    e.preventDefault();
  };
  const up = (e: PointerEvent): void => {
    if (e.pointerId === active) active = null;
  };

  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('lostpointercapture', up);
  return () => {
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    el.removeEventListener('lostpointercapture', up);
  };
}
