// Thumb steering (decisions.md, task 02): a drag that starts in the lower half
// of the screen steers. Only the horizontal movement counts, relative to where
// the thumb was; one pointer at a time.

export function attachThumb(el: HTMLElement, onDrag: (dxCss: number) => void): () => void {
  let active: number | null = null;
  let lastX = 0;

  const down = (e: PointerEvent): void => {
    if (active !== null) return;
    const rect = el.getBoundingClientRect();
    if (e.clientY < rect.top + rect.height / 2) return;
    active = e.pointerId;
    lastX = e.clientX;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // capture is a nicety; moves inside the element still arrive
    }
    e.preventDefault();
  };
  const move = (e: PointerEvent): void => {
    if (e.pointerId !== active) return;
    const dx = e.clientX - lastX;
    lastX = e.clientX;
    if (dx !== 0) onDrag(dx);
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
