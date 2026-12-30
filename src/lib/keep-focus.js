// Attachment: when a re-render removes or moves the focused element inside `region`, focus goes to the
// element that took over its id, or to the region itself, instead of falling back to <body>.
export function keepFocus(region) {
  let last = null;
  const onFocusIn = ({ target }) => { last = region.contains(target) && target !== region ? target : null; };
  // A press outside any control drops focus on purpose; pressing a control sets it again.
  const onPointerDown = () => { last = null; };
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("pointerdown", onPointerDown, true);
  const observer = new MutationObserver(() => {
    if (!last || document.activeElement !== document.body) return;
    const again = region.contains(last) ? last : last.id && region.querySelector(`#${CSS.escape(last.id)}`);
    (again || region).focus({ preventScroll: true });
  });
  observer.observe(region, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("pointerdown", onPointerDown, true);
  };
}
