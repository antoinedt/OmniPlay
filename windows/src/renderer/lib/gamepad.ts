// Game controllers (Xbox-style: ROG Ally, Xbox pads, PlayStation pads…) for the whole app, through
// the browser's Gamepad API.
//
// D-pad / left stick  move between buttons, posters and fields (or seek in a video)
// A                   select (play / pause in a video)
// B                   back: closes the player, a dialog or the picture viewer, else the side menu
// LB / RB             previous / next section of the side menu
// Right stick         scroll
// View                full screen on / off (remembered)
// Menu                to the side menu
//
// Directions are first sent as arrow keys to whatever has focus, so screens with their own arrow
// handling (the TV guide, the picture viewer) keep it; otherwise focus moves to the nearest item in
// that direction.

const FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Overlays that keep the controller to themselves (the topmost open one wins). */
const SCOPES = '.player-overlay, .tv-player, .image-viewer, .form-dialog, .confirm-dialog, [role="dialog"], [aria-modal="true"]';

type Dir = "up" | "down" | "left" | "right";
const ARROW: Record<Dir, string> = { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" };

function visible(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return false;
  const style = getComputedStyle(el);
  return style.visibility !== "hidden" && style.display !== "none";
}

function scope(): ParentNode {
  const open = Array.from(document.querySelectorAll(SCOPES)).filter(visible);
  return open[open.length - 1] ?? document;
}

function candidates(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => visible(el) && !el.closest("[inert]"));
}

function activeVideo(): HTMLVideoElement | null {
  const root = scope();
  if (root === document) return null;
  const video = (root as Element).querySelector("video");
  return video && visible(video) ? video : null;
}

function focusEl(el: HTMLElement): void {
  document.documentElement.classList.add("gamepad-nav");
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
}

/** The focusable item nearest to the current one in [dir] (by distance, favouring the same line). */
function moveFocus(dir: Dir): void {
  const list = candidates(scope());
  if (list.length === 0) return;
  const current = document.activeElement as HTMLElement | null;
  if (!current || current === document.body || !list.includes(current)) {
    focusEl(list[0]);
    return;
  }
  const a = current.getBoundingClientRect();
  const ax = a.left + a.width / 2;
  const ay = a.top + a.height / 2;
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of list) {
    if (el === current) continue;
    const b = el.getBoundingClientRect();
    const bx = b.left + b.width / 2;
    const by = b.top + b.height / 2;
    let primary: number;
    let ortho: number;
    if (dir === "right") { primary = b.left - a.right; ortho = Math.abs(by - ay); if (bx <= ax + 1) continue; }
    else if (dir === "left") { primary = a.left - b.right; ortho = Math.abs(by - ay); if (bx >= ax - 1) continue; }
    else if (dir === "down") { primary = b.top - a.bottom; ortho = Math.abs(bx - ax); if (by <= ay + 1) continue; }
    else { primary = a.top - b.bottom; ortho = Math.abs(bx - ax); if (by >= ay - 1) continue; }
    const score = Math.max(primary, 0) + ortho * 2.5;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  if (best) focusEl(best);
}

function sendKey(key: string): boolean {
  const target = (document.activeElement as HTMLElement | null) ?? document.body;
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

function direction(dir: Dir): void {
  const video = activeVideo();
  if (video && (dir === "left" || dir === "right") && !(document.activeElement instanceof HTMLSelectElement)) {
    // In a player: seek 10 s.
    video.currentTime = Math.max(0, video.currentTime + (dir === "right" ? 10 : -10));
    return;
  }
  if (sendKey(ARROW[dir])) return;
  moveFocus(dir);
}

function select(): void {
  const el = document.activeElement as HTMLElement | null;
  const video = activeVideo();
  if (video && (!el || el === document.body || el === video)) {
    if (video.paused) void video.play();
    else video.pause();
    return;
  }
  if (!el || el === document.body) {
    moveFocus("down");
    return;
  }
  if (el instanceof HTMLSelectElement) {
    try {
      (el as HTMLSelectElement & { showPicker?: () => void }).showPicker?.();
    } catch {
      /* not allowed */
    }
    return;
  }
  if (el instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "range"].includes(el.type)) {
    el.focus();
    return;
  }
  el.click();
}

function back(): void {
  // Screens and dialogs that close on Escape.
  if (sendKey("Escape")) return;
  const root = scope();
  if (root !== document) {
    const el = root as HTMLElement;
    // The video player closes when its backdrop is clicked; others have a close button.
    if (el.classList.contains("player-overlay")) {
      el.click();
      return;
    }
    const close = Array.from(el.querySelectorAll<HTMLElement>("button")).find((b) => /close|cancel|✕|×/i.test(b.textContent ?? "") || /close/i.test(b.getAttribute("aria-label") ?? ""));
    if (close) {
      close.click();
      return;
    }
  }
  const sidebar = document.querySelector<HTMLElement>(".sidebar-item.active") ?? document.querySelector<HTMLElement>(".sidebar-item");
  if (sidebar) focusEl(sidebar);
}

function switchSection(delta: number): void {
  const items = Array.from(document.querySelectorAll<HTMLElement>(".sidebar-item"));
  if (items.length === 0) return;
  const current = items.findIndex((el) => el.classList.contains("active"));
  const next = items[(Math.max(current, 0) + delta + items.length) % items.length];
  next.click();
  focusEl(next);
}

// Standard mapping button numbers.
const A = 0, B = 1, LB = 4, RB = 5, VIEW = 8, MENU = 9, UP = 12, DOWN = 13, LEFT = 14, RIGHT = 15;

export function startGamepad(): void {
  const held = new Map<string, number>(); // control → when it repeats next
  const REPEAT_FIRST = 380;
  const REPEAT_EVERY = 110;

  function press(name: string, pressed: boolean, now: number, action: () => void, repeat = false): void {
    if (!pressed) {
      held.delete(name);
      return;
    }
    const at = held.get(name);
    if (at === undefined) {
      held.set(name, now + REPEAT_FIRST);
      action();
    } else if (repeat && now >= at) {
      held.set(name, now + REPEAT_EVERY);
      action();
    }
  }

  // The mouse brings the normal look back (no controller focus ring).
  window.addEventListener("mousemove", () => document.documentElement.classList.remove("gamepad-nav"), { passive: true });

  function frame(now: number): void {
    const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter((p): p is Gamepad => !!p && p.connected) : [];
    if (pads.length > 0 && document.hasFocus()) {
      const pad = pads[0];
      const btn = (i: number) => !!pad.buttons[i]?.pressed;
      const lx = pad.axes[0] ?? 0;
      const ly = pad.axes[1] ?? 0;
      press("up", btn(UP) || ly < -0.55, now, () => direction("up"), true);
      press("down", btn(DOWN) || ly > 0.55, now, () => direction("down"), true);
      press("left", btn(LEFT) || lx < -0.55, now, () => direction("left"), true);
      press("right", btn(RIGHT) || lx > 0.55, now, () => direction("right"), true);
      press("a", btn(A), now, select);
      press("b", btn(B), now, back);
      press("lb", btn(LB), now, () => switchSection(-1));
      press("rb", btn(RB), now, () => switchSection(1));
      press("view", btn(VIEW), now, () => void window.api.toggleFullScreen());
      press("menu", btn(MENU), now, () => {
        const sidebar = document.querySelector<HTMLElement>(".sidebar-item.active");
        if (sidebar) focusEl(sidebar);
      });
      // Right stick: scroll what's under focus (or the page).
      const ry = pad.axes[3] ?? 0;
      if (Math.abs(ry) > 0.2) {
        let el: HTMLElement | null = (document.activeElement as HTMLElement | null) ?? null;
        while (el && el !== document.body && !(el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
        const target = el && el !== document.body ? el : (document.querySelector<HTMLElement>(".app-content") ?? document.scrollingElement as HTMLElement | null);
        target?.scrollBy({ top: ry * 24 });
      }
    }
    // Keep polling only while a controller is connected and the window is shown.
    if (pads.length > 0 && !document.hidden) requestAnimationFrame(frame);
    else running = false;
  }

  let running = false;
  const start = () => {
    if (running) return;
    running = true;
    requestAnimationFrame(frame);
  };
  // Polling starts when a controller connects (or is touched for the first time), not before.
  window.addEventListener("gamepadconnected", start);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && navigator.getGamepads && Array.from(navigator.getGamepads()).some((p) => p?.connected)) start();
  });
  if (navigator.getGamepads && Array.from(navigator.getGamepads()).some((p) => p?.connected)) start();
}
