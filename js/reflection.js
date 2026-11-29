// Reflections: one per day for each area (work, study, self-study, daily life), written from
// "+ Reflection" next to the Add button. The work reflection can hold a part for each task.
// Everything saves as you type. The Journal tab is the library of saved reflections.
import { hub } from "./registry.js";
import { $, DAYS, S, STATUS_LABEL, catName, dayDoc, esc, fmtDate, fmtTime, isoDay, keyDow, nowISO, toast, todayKey, write } from "./core.js";
import { fmtMins, routineFor } from "./today.js";
import { renderArchive } from "./archive.js";
import { ATT_LBL } from "./study.js";
import { clean, fromPlain, rteHTML, rteVal, toPlain } from "./rte.js";

const R_AREAS = [
    ["work", "Work"],
    ["study", "Study"],
    ["self", "Self-study"],
    ["life", "Daily life"],
  ],
  R_F = ["did", "learned", "mistakes", "improve"],
  T_F = ["learned", "mistakes", "improve"],
  F_LBL = { did: "What I did", learned: "What I learned", mistakes: "Mistakes", improve: "How I'll improve" };
const R_PH = {
  work: { did: "Tasks you worked on and finished", learned: "New skill, SQL trick, how a process works…", mistakes: "What went wrong at work, honestly", improve: "One concrete change for work tomorrow" },
  study: { did: "Classes, assignments, revision", learned: "Concepts that clicked, exam tips", mistakes: "Procrastinated, misread the brief, rushed…", improve: "How you'll study better tomorrow" },
  self: { did: "Courses, modules, practice", learned: "Takeaways from your course or reading", mistakes: "Skipped practice, lost focus…", improve: "Next step for your self-study" },
  life: { did: "Errands, exercise, cooking, people you saw, rest", learned: "About yourself, health, money, relationships", mistakes: "Habits that slipped", improve: "One small thing for tomorrow" },
};
const areaLabel = (a) => (R_AREAS.find((x) => x[0] === a) || ["", ""])[1];

// older shapes ("Study & courses", one flat reflection) are read as best we can
function reflAreas(r) {
  const blank = { work: {}, study: {}, self: {}, life: {} };
  if (!r) return blank;
  if (r.areas) return { ...blank, ...r.areas };
  return { ...blank, work: { did: r.did || "", learned: r.learned || "", mistakes: r.mistakes || "", improve: r.improve || "" } };
}
const partHas = (p) => T_F.some((f) => ((p || {})[f] || "").trim());
const areaHas = (a) => !!a && (R_F.some((f) => (a[f] || "").trim()) || Object.values(a.tasks || {}).some(partHas));
const fieldOf = (a, f) => {
  const own = (a[f] || "").trim(),
    parts = f === "did" ? [] : Object.values(a.tasks || {}).filter((p) => (p[f] || "").trim()).map((p) => `${p.title}: ${p[f].trim()}`);
  return [own, ...parts].filter(Boolean).join("\n");
};
function combine(areas, f) {
  const parts = R_AREAS.map(([k, l]) => [l, fieldOf(areas[k] || {}, f)]).filter((x) => x[1]);
  return parts.length === 1 && parts[0][0] === "Work" ? parts[0][1] : parts.map(([l, v]) => `${l}: ${v}`).join("\n");
}

// ---------- editor (a pop-up)
let rDate = todayKey(),
  rArea = "work",
  rDraft = null,
  rMood = 0,
  rDirty = false,
  openParts = new Set(),
  saveT = 0;
const dlg = document.createElement("dialog");
dlg.id = "rdlg";
dlg.className = "rdlg";
document.body.appendChild(dlg);

function load(date) {
  rDate = date;
  const r = S.refl[date];
  rDraft = JSON.parse(JSON.stringify(reflAreas(r)));
  rMood = (r && r.mood) || 0;
  rDirty = false;
}
// tasks worked on that day come first in the task picker
function touched(day) {
  return S.tasks.filter(
    (t) =>
      (t.log || []).some((l) => isoDay(l.at) === day && l.note !== "Task added") ||
      (t.days || []).some((p) => p.day === day) ||
      isoDay(t.createdAt) === day,
  );
}
function workLogFor(day) {
  return S.tasks
    .map((t) => ({ t, entries: (t.log || []).filter((l) => isoDay(l.at) === day && l.note !== "Task added") }))
    .filter((x) => x.entries.length || isoDay(x.t.createdAt) === day);
}
// a short "from your day" list to jog your memory
function autoList(area, k) {
  const L = [];
  if (area === "work") {
    workLogFor(k).forEach((x) =>
      L.push(`<b>${esc(x.t.title)}</b> <span class="muted">(${esc(STATUS_LABEL[x.t.status])} ${+x.t.progress || 0}%)</span>${x.entries.length ? ": " + x.entries.slice(-3).map((e) => esc(e.note)).join("; ") : ""}`),
    );
  } else if (area === "study") {
    S.asg.filter((a) => ["submitted", "graded"].includes(a.status) && isoDay(a.doneAt) === k).forEach((a) => L.push(`<b>${esc(a.title)}</b> <span class="muted">(submitted)</span>`));
    S.todos.filter((t) => t.kind === "study" && t.done && isoDay(t.doneAt) === k).forEach((t) => L.push(esc(t.title)));
    const cs = hub.classesOn ? hub.classesOn(k) : [];
    if (cs.length) L.push(`Classes: ${cs.map((c) => `${esc(hub.subjLabel(c.subj))}${hub.attOf(c, k) ? ` <span class="muted">(${ATT_LBL[hub.attOf(c, k)].toLowerCase()})</span>` : ""}`).join(", ")}`);
  } else if (area === "self") {
    S.todos.filter((t) => t.kind === "self" && t.done && isoDay(t.doneAt) === k).forEach((t) => L.push(esc(t.title)));
    S.courses.forEach((c) => {
      const m = S.time.filter((x) => x.type === "course" && x.ref === c.id && x.date === k).reduce((a, x) => a + (+x.mins || 0), 0),
        md = (c.modules || []).filter((x) => x.done && isoDay(x.doneAt) === k);
      if (m || md.length) L.push(`<b>${esc(c.name)}</b> <span class="muted">${[m ? fmtMins(m) : "", md.length ? md.length + " module" + (md.length > 1 ? "s" : "") + " done" : ""].filter(Boolean).join(", ")}</span>`);
    });
  } else {
    const dd = dayDoc(k),
      its = routineFor(k).filter((r) => !(dd.skip || {})[r.id]),
      dn = its.filter((r) => (dd.done || {})[r.id]).length,
      h = hub.hDoc(k),
      sl = hub.sleepMins(h.sleep);
    if (its.length) L.push(`Routine: ${dn} of ${its.length} ticked`);
    const todos = S.todos.filter((t) => !t.kind && t.done && isoDay(t.doneAt) === k);
    if (todos.length) L.push(`To-dos done: ${todos.map((t) => esc(t.title)).join(", ")}`);
    if (sl) L.push(`Slept ${hub.fmtHM(sl)}`);
    if (h.water) L.push(`Water: ${h.water} cups`);
  }
  return L;
}
const rich = (o, f) => o[f + "Html"] || fromPlain(o[f] || "");
// "What I did" starts filled in from the day's ticked steps and logged updates
function didFrom(area, k) {
  let L = [];
  if (area === "work")
    L = workLogFor(k)
      .map(({ t, entries }) => {
        const bits = entries
          .map((e) => {
            const n = e.note || "";
            if (/^(Status|Progress)\b|^Task added/.test(n)) return "";
            if (n.startsWith("Step done: ")) return n.slice(11);
            if (n.startsWith("Bottleneck solved: ")) return "solved " + n.slice(19);
            if (n.startsWith("Bottleneck: ")) return "stuck on " + n.slice(12);
            return n;
          })
          .filter(Boolean);
        return bits.length ? `<b>${esc(t.title)}</b>: ${esc([...new Set(bits)].join("; "))}` : "";
      })
      .filter(Boolean);
  else if (area === "study" || area === "self") L = autoList(area, k);
  return L.length ? `<ul>${L.map((x) => `<li>${x}</li>`).join("")}</ul>` : "";
}
let prefilled = "";
const prefSeen = new Set();
function drawEditor() {
  if (rDraft && !prefSeen.has(rDate + rArea) && (prefSeen.add(rDate + rArea), true) && !(rDraft[rArea] || {}).did && !(rDraft[rArea] || {}).didHtml) {
    const h = didFrom(rArea, rDate);
    if (h) {
      rDraft[rArea] = { ...(rDraft[rArea] || {}), didHtml: h, did: toPlain(h) };
      prefilled = rDate + rArea;
    }
  }
  const a = rDraft[rArea] || {},
    auto = autoList(rArea, rDate),
    dayName = rDate === todayKey() ? "Today" : DAYS[keyDow(rDate)] + ", " + fmtDate(rDate).replace(/^\w+, /, "");
  let tasksHtml = "";
  if (rArea === "work") {
    const parts = a.tasks || {},
      ids = Object.keys(parts),
      near = touched(rDate).filter((t) => !parts[t.id]),
      rest = S.tasks.filter((t) => !parts[t.id] && !near.includes(t)).sort((x, y) => (y.updatedAt || "").localeCompare(x.updatedAt || ""));
    tasksHtml = `<div class="rd-tasks"><div class="rd-sh">For a specific task <span class="muted">· optional</span></div>
      ${ids
        .map((id) => {
          const p = parts[id],
            op = openParts.has(id);
          return `<div class="rd-part ${op ? "open" : ""}"><button type="button" class="rd-ph" data-rdpart="${esc(id)}"><span class="rd-pt">${esc(p.title || "Task")}</span>${partHas(p) ? "" : '<span class="tl-tag warn">empty</span>'}<span class="bn-chev">›</span></button>
          ${op ? `<div class="rd-pb">${T_F.map((f) => `<div class="f"><span class="flab">${F_LBL[f]}</span>${rteHTML(`rd-t-${id}-${f}`, rich(p, f), R_PH.work[f], "short")}</div>`).join("")}<button type="button" class="linkbtn small danger" data-rdpartdel="${esc(id)}">Remove this task</button></div>` : ""}</div>`;
        })
        .join("")}
      ${
        near.length || rest.length ?
          `<select id="rd-addtask" class="rd-add"><option value="">+ Add a task…</option>${near.length ? `<optgroup label="Worked on ${esc(dayName.toLowerCase() === "today" ? "today" : "this day")}">${near.map((t) => `<option value="${esc(t.id)}">${esc(t.title)}</option>`).join("")}</optgroup>` : ""}${rest.length ? `<optgroup label="Other tasks">${rest.map((t) => `<option value="${esc(t.id)}">${esc(t.title)}</option>`).join("")}</optgroup>` : ""}</select>`
        : ""
      }</div>`;
  }
  dlg.innerHTML = `<form method="dialog" class="rd" id="rd-form">
    <div class="rd-top"><div class="seg sm rd-areas">${R_AREAS.map(([k, l]) => `<button type="button" data-rdarea="${k}" aria-pressed="${rArea === k}">${l}${areaHas(rDraft[k]) ? '<i class="r-dot"></i>' : ""}</button>`).join("")}</div><button type="button" class="iconbtn" data-rdclose aria-label="Close">✕</button></div>
    <div class="rd-head"><div><h3>${esc(areaLabel(rArea))} reflection</h3><span class="muted small">${esc(dayName)}</span></div><input type="date" id="rd-date" value="${rDate}" aria-label="Date"></div>
    ${auto.length ? `<details class="rd-auto"><summary>From your day · ${auto.length}</summary><ul>${auto.map((x) => `<li>${x}</li>`).join("")}</ul></details>` : ""}
    <div class="rd-fields">${R_F.map((f) => `<div class="f"><span class="flab">${F_LBL[f]}${f === "did" && prefilled === rDate + rArea ? ' <span class="muted rd-pre">· filled in from your day, change anything</span>' : ""}</span>${rteHTML("rd-" + f, rich(a, f), R_PH[rArea][f], "short")}</div>`).join("")}</div>
    ${tasksHtml}
    ${rArea === "life" ? `<div class="f"><span class="flab">Energy today <span class="muted">(1 low – 5 great)</span></span><div class="mood rd-mood">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-rdmood="${n}" aria-pressed="${rMood === n}">${n}</button>`).join("")}</div></div>` : ""}
    <div class="rd-foot"><span class="autosave" id="rd-saved">${S.refl[rDate] && S.refl[rDate].updatedAt ? "Saved " + fmtTime(S.refl[rDate].updatedAt) : "Saves as you type"}</span>${areaHas(a) ? `<button type="button" class="linkbtn small danger" data-rdclear>${clearAsk ? "Tap again to clear" : "Clear this " + esc(areaLabel(rArea).toLowerCase()) + " reflection"}</button>` : ""}<button type="button" class="btn primary" data-rdclose>Done</button></div>
  </form>`;
}
let clearAsk = false;
function sync() {
  if (!rDraft || !dlg.open) return;
  const a = (rDraft[rArea] = { ...(rDraft[rArea] || {}) });
  R_F.forEach((f) => {
    if (!document.getElementById("rd-" + f)) return;
    const h = rteVal("rd-" + f);
    a[f + "Html"] = h;
    a[f] = toPlain(h);
  });
  Object.entries(a.tasks || {}).forEach(([id, p]) =>
    T_F.forEach((f) => {
      if (!document.getElementById(`rd-t-${id}-${f}`)) return;
      const h = rteVal(`rd-t-${id}-${f}`);
      p[f + "Html"] = h;
      p[f] = toPlain(h);
    }),
  );
}
function saveRefl() {
  clearTimeout(saveT);
  sync();
  const areas = JSON.parse(JSON.stringify(rDraft));
  const any = R_AREAS.some(([k]) => areaHas(areas[k])) || rMood;
  if (!any) {
    if (S.refl[rDate]) {
      delete S.refl[rDate];
      if (hub.db) write("reflections/" + rDate, () => hub.db.doc("reflections/" + rDate).delete());
    }
  } else {
    const data = { date: rDate, areas, did: combine(areas, "did"), learned: combine(areas, "learned"), mistakes: combine(areas, "mistakes"), improve: combine(areas, "improve"), mood: rMood, updatedAt: nowISO() };
    S.refl[rDate] = data;
    if (hub.db) write("reflections/" + rDate, () => hub.db.doc("reflections/" + rDate).set(data));
  }
  rDirty = false;
  const s = $("#rd-saved");
  if (s) s.textContent = any ? "Saved " + fmtTime(nowISO()) : "Nothing to save yet";
  dlg.querySelectorAll("[data-rdarea]").forEach((b) => {
    const on = areaHas(rDraft[b.dataset.rdarea]),
      d = b.querySelector(".r-dot");
    if (on && !d) b.insertAdjacentHTML("beforeend", '<i class="r-dot"></i>');
    else if (!on && d) d.remove();
  });
}
const schedule = () => {
  rDirty = true;
  const s = $("#rd-saved");
  if (s) s.textContent = "Saving…";
  clearTimeout(saveT);
  saveT = setTimeout(saveRefl, 700);
};
function redraw() {
  const sc = dlg.querySelector(".rd") ? dlg.querySelector(".rd").scrollTop : 0;
  drawEditor();
  const f = dlg.querySelector(".rd");
  if (f) f.scrollTop = sc;
}
// open the editor: openRefl(date, area, taskId)
function openRefl(date, area, taskId) {
  if (dlg.open) saveRefl();
  prefSeen.clear();
  prefilled = "";
  load(date || todayKey());
  rArea = area || R_AREAS.find(([k]) => areaHas(rDraft[k]))?.[0] || "work";
  openParts = new Set();
  clearAsk = false;
  if (taskId) {
    const t = S.tasks.find((x) => x.id === taskId);
    const a = (rDraft.work = rDraft.work || {});
    a.tasks = a.tasks || {};
    if (!a.tasks[taskId]) a.tasks[taskId] = { title: t ? t.title : "Task" };
    openParts.add(taskId);
  }
  drawEditor();
  if (!dlg.open) dlg.showModal();
  dlg.querySelector(".rd").scrollTop = 0;
  const first = taskId ? dlg.querySelector(`#rd-t-${CSS.escape(taskId)}-learned`) : dlg.querySelector("#rd-did");
  if (first && !matchMedia("(hover: none)").matches) first.focus();
}
dlg.addEventListener("input", schedule);
dlg.addEventListener("change", (e) => {
  if (e.target.id === "rd-date") {
    saveRefl();
    load(e.target.value || todayKey());
    openParts = new Set();
    redraw();
  } else if (e.target.id === "rd-addtask" && e.target.value) {
    sync();
    const t = S.tasks.find((x) => x.id === e.target.value),
      a = (rDraft.work = rDraft.work || {});
    a.tasks = { ...(a.tasks || {}), [t.id]: { title: t.title } };
    openParts.add(t.id);
    redraw();
    dlg.querySelector(`#rd-t-${CSS.escape(t.id)}-learned`)?.focus();
  }
});
dlg.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.rdclose !== undefined) {
    saveRefl();
    dlg.close();
  } else if (b.dataset.rdarea) {
    saveRefl();
    rArea = b.dataset.rdarea;
    clearAsk = false;
    redraw();
  } else if (b.dataset.rdpart) {
    sync();
    const id = b.dataset.rdpart;
    openParts.has(id) ? openParts.delete(id) : openParts.add(id);
    redraw();
  } else if (b.dataset.rdpartdel) {
    sync();
    delete rDraft.work.tasks[b.dataset.rdpartdel];
    saveRefl();
    redraw();
  } else if (b.dataset.rdmood) {
    rMood = rMood === +b.dataset.rdmood ? 0 : +b.dataset.rdmood;
    saveRefl();
    redraw();
  } else if (b.dataset.rdclear !== undefined) {
    if (!clearAsk) {
      clearAsk = true;
      b.textContent = "Tap again to clear";
      return;
    }
    clearAsk = false;
    rDraft[rArea] = {};
    saveRefl();
    redraw();
  }
});
dlg.addEventListener("close", () => {
  if (rDirty) saveRefl();
  hub.render();
});
dlg.addEventListener("cancel", () => saveRefl());

// ---------- "+ Reflection" next to the Add button
{
  const row = $("#quick .qrow");
  row.insertAdjacentHTML(
    "beforeend",
    `<span class="rq"><button type="button" class="btn rq-btn" id="rq-btn" aria-haspopup="menu" aria-expanded="false" aria-label="Write a reflection"><span class="rq-l">+ Reflection</span><span class="rq-s" aria-hidden="true">✎</span></button><span class="rq-menu" id="rq-menu" role="menu" hidden>${R_AREAS.map(([k, l]) => `<button type="button" role="menuitem" data-rqarea="${k}">${l}${S.refl[todayKey()] && areaHas(reflAreas(S.refl[todayKey()])[k]) ? ' <i class="r-dot"></i>' : ""}</button>`).join("")}</span></span>`,
  );
}
const rqMenu = () => $("#rq-menu");
function fillMenu() {
  const A = reflAreas(S.refl[todayKey()]);
  rqMenu().innerHTML =
    `<span class="rq-h">Reflect on today</span>` +
    R_AREAS.map(([k, l]) => `<button type="button" role="menuitem" data-rqarea="${k}"><span>${l}</span>${areaHas(A[k]) ? '<span class="rq-done">✓ written</span>' : ""}</button>`).join("");
}
document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("#rq-btn");
  const m = rqMenu();
  if (b) {
    fillMenu();
    m.hidden = !m.hidden;
    b.setAttribute("aria-expanded", !m.hidden);
    return;
  }
  const it = e.target.closest && e.target.closest("[data-rqarea]");
  if (it) {
    m.hidden = true;
    openRefl(todayKey(), it.dataset.rqarea);
    return;
  }
  if (!m.hidden && !(e.target.closest && e.target.closest("#rq-menu"))) m.hidden = true;
  if (e.target.closest && e.target.closest("[data-rqopen]")) {
    e.stopPropagation();
    fillMenu();
    rqMenu().hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  const o = e.target.closest && e.target.closest("[data-openrefl]");
  if (o) {
    const [d, a, t] = o.dataset.openrefl.split("|");
    openRefl(d || todayKey(), a || undefined, t || undefined);
  }
});

// ---------- where reflections show up
const snip = (a) => R_F.filter((f) => (a[f] || "").trim()).map((f) => `<div class="rc-row"><span>${F_LBL[f]}</span><div class="clamp c2">${esc(a[f])}</div></div>`).join("");
// a card for one area on a given day (Today, Study, Self-study pages)
function reflCard(area, day = todayKey()) {
  const a = reflAreas(S.refl[day])[area] || {},
    has = areaHas(a),
    L = areaLabel(area);
  return `<div class="panel rcard ${has ? "has" : ""}"><div class="rc-h"><span class="rc-ic">✎</span><b>${esc(L)} reflection</b><span class="muted small">${day === todayKey() ? "today" : esc(fmtDate(day))}</span><button type="button" class="btn sm ${has ? "" : "primary"}" data-openrefl="${day}|${area}">${has ? "Edit" : "+ Reflect"}</button></div>${has ? snip(a) : `<p class="small muted" style="margin:0">${{ work: "What went well at work today, and what you'd change?", study: "How did studying go today?", self: "What did you get out of your self-study today?", life: "How was your day?" }[area]}</p>`}</div>`;
}
// the task's own part of the work reflection, on its day page
function taskReflBlock(t, day) {
  const p = ((reflAreas(S.refl[day]).work || {}).tasks || {})[t.id];
  const body = partHas(p)
    ? T_F.filter((f) => (p[f] || "").trim()).map((f) => `<div class="rc-row"><span>${F_LBL[f]}</span><div class="rt-view">${clean(rich(p, f))}</div></div>`).join("")
    : `<p class="small muted" style="margin:0">What you learned on this task, mistakes, and how you'll improve.</p>`;
  return `<section class="dsec s-refl"><div class="dsec-h"><span class="dsec-ic">✎</span><span class="dsec-t">Reflection</span><button type="button" class="btn sm ${partHas(p) ? "" : "primary"}" data-openrefl="${day}|work|${esc(t.id)}" style="margin-left:auto">${partHas(p) ? "Edit" : "+ Reflect"}</button></div>${body}</section>`;
}
function renderReflCards() {
  const tk = todayKey();
  const put = (id, html) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = html;
  };
  put("today-refl", reflCard("life", tk));
  const self = S.sub === "plan" || S.sub === "selfnotes";
  put("study-refl", reflCard(self ? "self" : "study", tk));
  put("growth-refl", reflCard("self", tk));
}
// Journal: the library of saved reflections
let delAllAsk = false;
function renderReflect() {
  renderArchive();
  const n = Object.keys(S.refl).length,
    b = $("#refl-delall");
  if (b) {
    b.hidden = !n;
    b.textContent = delAllAsk ? `Tap again to delete all ${n}` : "Delete all reflections";
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("#refl-delall");
  if (!b) return;
  if (!delAllAsk) {
    delAllAsk = true;
    renderReflect();
    setTimeout(() => {
      delAllAsk = false;
      if (S.view === "reflect") renderReflect();
    }, 4000);
    return;
  }
  delAllAsk = false;
  const keys = Object.keys(S.refl);
  keys.forEach((k) => {
    delete S.refl[k];
    if (hub.db) write("reflections/" + k, () => hub.db.doc("reflections/" + k).delete());
  });
  toast(`Deleted ${keys.length} reflection${keys.length === 1 ? "" : "s"}`);
  hub.render();
});

Object.defineProperties(hub, {
  R_AREAS: { get: () => R_AREAS, enumerable: true },
  areaHas: { get: () => areaHas, enumerable: true },
  reflAreas: { get: () => reflAreas, enumerable: true },
  renderReflect: { get: () => renderReflect, enumerable: true },
  renderReflCards: { get: () => renderReflCards, enumerable: true },
  openRefl: { get: () => openRefl, enumerable: true },
  taskReflBlock: { get: () => taskReflBlock, enumerable: true },
  rArea: { get: () => rArea, set: (v) => (rArea = v), enumerable: true },
  rDate: { get: () => rDate, set: (v) => (rDate = v), enumerable: true },
  rDirty: { get: () => rDirty, set: (v) => (rDirty = v), enumerable: true },
  rDraft: { get: () => rDraft, set: (v) => (rDraft = v), enumerable: true },
});
