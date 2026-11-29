// Motion: cursor spotlight on cards, scroll reveal when a page opens, smooth mouse-wheel scrolling.
// Hover feedback itself is in css/details.css. Everything here is off when "reduce motion" is on.
import { S } from "./core.js";

const still = matchMedia("(prefers-reduced-motion: reduce)"),
  fine = matchMedia("(hover: hover) and (pointer: fine)");

// ---------- cursor spotlight: a soft glow that follows the pointer across a card
const SPOT = ".panel,.task,.pv-head,.pv-today,.b-stat,.b-stuck,.b-tile,.b-day,.pin,.rcard,.tp-box,.tsteps";
let spotEl = null;
const canSpot = new WeakMap(); // cards that already have a picture background keep it
document.addEventListener(
  "pointermove",
  (e) => {
    if (still.matches || !fine.matches || e.pointerType !== "mouse") return;
    const el = e.target.closest && e.target.closest(SPOT);
    if (el !== spotEl) {
      spotEl?.classList.remove("spot-on");
      spotEl = el;
      if (el) {
        if (!canSpot.has(el)) canSpot.set(el, getComputedStyle(el).backgroundImage === "none");
        if (canSpot.get(el)) el.classList.add("spot-on");
      }
    }
    if (!el || !canSpot.get(el)) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mx", e.clientX - r.left + "px");
    el.style.setProperty("--my", e.clientY - r.top + "px");
  },
  { passive: true },
);
document.addEventListener(
  "pointerleave",
  (e) => {
    if (e.target !== spotEl) return;
    spotEl.classList.remove("spot-on");
    spotEl = null;
  },
  true,
);

// ---------- scroll reveal: when a page opens, its cards rise in; ones further down wait until you scroll to them
const RV = ".panel,.task,.pv>:not(.b-tiles),.b-tile,.pin,.pin-refl,.sechead,.rcard,.tp-box,.tsteps,.stats,.chips,.now";
const io = "IntersectionObserver" in window ? new IntersectionObserver((es) => es.forEach((x) => x.isIntersecting && show(x.target)), { rootMargin: "0px 0px 40px 0px" }) : null;
function show(el, delay = 0) {
  io?.unobserve(el);
  el.style.setProperty("--rd", delay + "ms");
  requestAnimationFrame(() => el.classList.add("rv-in"));
  // tidy up so hover effects work normally afterwards
  setTimeout(() => {
    el.classList.remove("rv", "rv-in");
    el.style.removeProperty("--rd");
  }, 700 + delay);
}
function reveal() {
  if (still.matches || !io) return;
  document.querySelectorAll(".rv").forEach((el) => (io.unobserve(el), el.classList.remove("rv", "rv-in")));
  const view = document.querySelector(".view:not([hidden])");
  if (!view) return;
  const L = [...view.querySelectorAll(RV)].filter((el) => !el.closest("dialog") && el.offsetParent && !el.parentElement.closest(RV)),
    vh = innerHeight;
  let n = 0;
  L.forEach((el) => {
    const top = el.getBoundingClientRect().top;
    if (top > vh * 2.5) return; // far down: just leave it visible
    el.classList.add("rv");
    if (top < vh) show(el, Math.min(n++, 7) * 45);
    else io.observe(el);
  });
}
let lastKey = "";
const onPage = () => {
  const k = location.hash.split("?")[0];
  if (k === lastKey) return;
  lastKey = k;
  requestAnimationFrame(() => requestAnimationFrame(reveal));
};
addEventListener("hashchange", onPage);
{
  const wait = setInterval(() => {
    if (!S.ready || !document.querySelector(".view:not([hidden])")) return;
    clearInterval(wait);
    onPage();
  }, 150);
}

// ---------- smooth scroll: mouse-wheel notches glide instead of jumping (trackpads and touch stay native)
let target = null,
  raf = 0;
const scroller = (el, dy) => {
  for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    const s = getComputedStyle(n);
    if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 1) {
      if ((dy > 0 && n.scrollTop + n.clientHeight < n.scrollHeight - 1) || (dy < 0 && n.scrollTop > 0)) return true;
    }
  }
  return false;
};
function glide() {
  const y = scrollY,
    d = target - y;
  if (Math.abs(d) < 0.6) {
    scrollTo({ top: target, behavior: "instant" });
    target = null;
    raf = 0;
    return;
  }
  scrollTo({ top: y + d * 0.16, behavior: "instant" });
  raf = requestAnimationFrame(glide);
}
addEventListener(
  "wheel",
  (e) => {
    if (still.matches || !fine.matches || e.ctrlKey || e.shiftKey || e.deltaX) return;
    const step = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
    if (Math.abs(step) < 50 || document.querySelector("dialog[open]") || scroller(e.target, step)) {
      if (raf) cancelAnimationFrame(raf), (raf = 0), (target = null);
      return;
    }
    e.preventDefault();
    const max = document.documentElement.scrollHeight - innerHeight;
    target = Math.max(0, Math.min(max, (target ?? scrollY) + step));
    if (!raf) raf = requestAnimationFrame(glide);
  },
  { passive: false },
);
// any other scroll (keys, scrollbar, jumping to a field) stops the glide
["keydown", "pointerdown", "touchstart"].forEach((t) =>
  addEventListener(t, () => raf && (cancelAnimationFrame(raf), (raf = 0), (target = null)), { passive: true }),
);

// ---------- page change: the new page slides in, numbers count up, rings and bars fill
const ease = (x) => 1 - Math.pow(1 - x, 3);
function countUp(el) {
  const to = +el.dataset.count;
  if (!isFinite(to) || to <= 0) return;
  const t0 = performance.now(),
    dur = 700 + Math.min(to, 100) * 4;
  const step = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    el.textContent = Math.round(to * ease(p));
    if (p < 1) requestAnimationFrame(step);
  };
  el.textContent = "0";
  requestAnimationFrame(step);
}
function fillUp(view) {
  view.querySelectorAll("[data-count]").forEach(countUp);
  view.querySelectorAll(".rg-fg").forEach((c) => {
    const v = c.getAttribute("stroke-dasharray");
    c.style.transition = "none";
    c.style.strokeDasharray = "0 100";
    c.getBoundingClientRect();
    c.style.transition = "stroke-dasharray 1s cubic-bezier(.3,1.1,.4,1)";
    requestAnimationFrame(() => (c.style.strokeDasharray = v));
  });
  view.querySelectorAll(".b-db i,.bar i,.mini-bar i").forEach((b) => {
    const w = b.style.width;
    if (!w || w === "0%") return;
    b.style.transition = "none";
    b.style.width = "0%";
    b.getBoundingClientRect();
    b.style.transition = "width .9s cubic-bezier(.3,1,.4,1) .15s";
    requestAnimationFrame(() => (b.style.width = w));
  });
}
addEventListener("hashchange", () => {
  if (still.matches) return;
  requestAnimationFrame(() => {
    const v = document.querySelector(".view:not([hidden])");
    if (!v) return;
    v.classList.remove("vt-in");
    v.getBoundingClientRect();
    v.classList.add("vt-in");
    setTimeout(() => v.classList.remove("vt-in"), 500);
    requestAnimationFrame(() => fillUp(v));
  });
});
{
  const w2 = setInterval(() => {
    const v = document.querySelector(".view:not([hidden])");
    if (!S.ready || !v || still.matches) return;
    clearInterval(w2);
    setTimeout(() => fillUp(v), 120);
  }, 150);
}

// ---------- tilt: cards lean a little toward the pointer
const TILT = ".b-card,.b-stat,.b-head,.task,.pin,.b-day,.rcard";
let tiltEl = null;
document.addEventListener(
  "pointermove",
  (e) => {
    if (still.matches || !fine.matches || e.pointerType !== "mouse") return;
    const el = e.target.closest && e.target.closest(TILT);
    if (tiltEl && tiltEl !== el) {
      tiltEl.style.transform = "";
      tiltEl.classList.remove("tilting");
    }
    tiltEl = el;
    if (!el || e.buttons || el.matches(":focus-within") || el.closest(".selmode")) {
      if (el) (el.style.transform = ""), el.classList.remove("tilting");
      return;
    }
    const r = el.getBoundingClientRect(),
      x = (e.clientX - r.left) / r.width - 0.5,
      y = (e.clientY - r.top) / r.height - 0.5,
      k = Math.max(1.2, 5 - r.width / 160); // big cards lean less
    el.classList.add("tilting");
    el.style.transform = `perspective(900px) rotateX(${(-y * k).toFixed(2)}deg) rotateY(${(x * k).toFixed(2)}deg) translateY(-2px)`;
  },
  { passive: true },
);
document.addEventListener(
  "pointerleave",
  (e) => {
    if (e.target !== tiltEl) return;
    tiltEl.style.transform = "";
    tiltEl.classList.remove("tilting");
    tiltEl = null;
  },
  true,
);

// ---------- ambient light: soft colour drifting slowly behind everything
if (!still.matches) {
  const a = document.createElement("div");
  a.className = "ambient";
  a.setAttribute("aria-hidden", "true");
  a.innerHTML = "<i></i><i></i><i></i>";
  document.body.prepend(a);
  document.body.classList.add("amb-on");
}
