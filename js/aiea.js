// AI Engineering Academy: adds the course to Daybook from the curriculum file, checks the import,
// and takes in "class updates" from either tutor (ChatGPT or Claude). Nothing here needs the other tutor.
import { hub } from "./registry.js";
import { $, S, esc, fmtDate, nowISO, saveCats, strip, toast, todayKey } from "./core.js";
import { AIEA } from "./aiea-data.js";

const CID = "ai-engineering-academy"; // stable course key
// note groups that belong to this course only
const NOTE_GROUPS = [
  ["textbook", "Textbooks (PDF)"],
  ["classnotes", "After-class notes"],
  ["workbook", "Practice workbook"],
  ["solutions", "Worked solutions"],
  ["realworld", "AI in the Real World"],
  ["project", "Project resources"],
  ["reading", "Reading"],
  ["other", "Other"],
];
const GROUPS_DB = NOTE_GROUPS.map(([key, label]) => ({ key, label })); // Firestore can't store a list inside a list
const isAiea = (t) => t.plan === "aiea" || t.course === CID;
const sessId = (d) => "aiea-s-" + d.replace(/-/g, "");
const msId = (d) => "aiea-m-" + d.replace(/-/g, "");
// which skill each lesson builds, by textbook volume
const VOL_SKILL = { "01": "api", "02": "llm", "03": "llm", "04": "api", "05": "agent", "06": "agent", "07": "ml", "08": "agent", "09": "agent" };
const lessonVol = (id) => (AIEA.volumes.find((v) => v[2].split(/,\s*/).some((x) => lessonIn(id, x))) || [])[0];
function lessonIn(id, spec) {
  const m = spec.match(/L(\d\d)(?:–L(\d\d))?/);
  if (!m) return false;
  const n = +id.slice(1);
  return m[2] ? n >= +m[1] && n <= +m[2] : n === +m[1];
}
let tagMap = {}; // spec tag -> the tag actually used in this Daybook (existing ones reused)
function ensureSkills() {
  let changed = false;
  tagMap = {};
  for (const [name, tag, alias] of AIEA.skills) {
    const ex =
      S.cats.find((c) => alias.includes((c.tag || "").toLowerCase())) ||
      S.cats.find((c) => (c.name || "").toLowerCase() === name.toLowerCase()) ||
      S.cats.find((c) => (c.name || "").toLowerCase().split(/\s*\/\s*/)[0] === name.toLowerCase().split(/\s*\/\s*/)[0]);
    if (ex) tagMap[tag] = ex.tag;
    else {
      S.cats.push({ name, tag });
      tagMap[tag] = tag;
      changed = true;
    }
  }
  if (changed) saveCats();
}
const skillOf = (lid) => tagMap[VOL_SKILL[lessonVol(lid)]] || "";

const GUIDE = `How this course is kept in Daybook

Collections in this folder (use the tag filter):
• Textbooks (PDF): one entry per volume. A volume only counts as available once its PDF is uploaded here (Upload PDF / file); until then it is marked "not yet available".
• After-class notes: what was actually discussed, questions, misconceptions cleared up, takeaways, next steps.
• Practice workbook: questions, scenarios and coding challenges to try first.
• Worked solutions: kept separate so you attempt the workbook first.
• AI in the Real World: a news item, research result or case study per lesson, with source and date.
• Project resources: the 10 projects and anything you build for them.
• Reading: the suggested reference links per module.

Textbook vs teacher
The textbook is the stable base you read, highlight and annotate on your own. The teacher (ChatGPT or Claude) explains it differently: other examples, demos, live coding, questions. Annotated PDFs are never overwritten: corrections come as a new version, news as a dated supplement.

Progress rules
A lesson is ticked only after you show you understand it, not because it was scheduled or taught. Study time is logged only when the real minutes are known.

Status on 29 Nov 2026
L01 (Modern AI ecosystem) and L36 (What is an API? HTTP basics) have been introduced but not assessed. Nothing is complete yet.

Two independent tutors
ChatGPT and Claude each teach and keep records on their own. After a class, ask the tutor for a "Daybook class update" and paste it in Courses → AI Engineering Academy → Paste class update. Commands: Start class · Continue class · End class · Review · Test me · Show my progress.`;

function buildOps() {
  const ex = S.courses.find((c) => c.id === CID),
    mods = ((ex && ex.modules) || []).map((m) => ({ ...m }));
  const ordered = AIEA.lessons.map((l) => {
    const m = mods.find((x) => x.id === l.id) || mods.find((x) => (x.title || "").trim() === l.title);
    return m ? { ...m, id: l.id } : { id: l.id, title: l.title, done: false };
  });
  const extra = mods.filter((m) => !ordered.some((o) => o.id === m.id)); // anything you added yourself stays
  const course = {
    ...(ex ? strip(ex) : { createdAt: nowISO() }),
    name: AIEA.name,
    target: (ex && ex.target) || AIEA.target,
    modules: [...ordered, ...extra],
    skills: [...new Set([...((ex && ex.skills) || []), ...AIEA.skills.map(([, t]) => tagMap[t])])],
    noteTags: GROUPS_DB,
  };
  const have = new Set(S.todos.map((t) => t.id)),
    todos = [];
  AIEA.sessions.forEach(([date, title, lid, mins]) => {
    const id = sessId(date);
    if (have.has(id)) return; // keep sessions you've ticked or edited
    todos.push([
      "set",
      id,
      { title: `${lid} · ${title}`, date, done: false, doneAt: "", createdAt: nowISO(), kind: "self", cat: skillOf(lid), course: CID, mod: lid, mins, plan: "aiea" },
    ]);
  });
  AIEA.milestones.forEach(([date, title]) => {
    const id = msId(date);
    if (have.has(id)) return;
    todos.push(["set", id, { title: `🏁 Project: ${title}`, date, done: false, doneAt: "", createdAt: nowISO(), kind: "self", cat: "", course: CID, plan: "aiea" }]);
  });
  const haveN = new Set(S.snotes.map((n) => n.id)),
    notes = [],
    note = (id, rec) => !haveN.has(id) && notes.push(["set", id, { course: CID, subj: "", url: "", createdAt: nowISO(), updatedAt: nowISO(), ...rec }]);
  note("aiea-n-guide", { kind: "note", tag: "other", title: "Start here: how this course is organised", body: GUIDE });
  note("aiea-n-hub", { kind: "link", tag: "other", title: "ChatGPT learning hub (ChatGPT's own records)", body: "ChatGPT keeps its own copy of the course here. Daybook does not depend on it.", url: AIEA.hub });
  AIEA.volumes.forEach(([v, topic, ids]) =>
    note("aiea-n-vol" + v, {
      kind: "note",
      tag: "textbook",
      title: `Textbook Vol ${v} — ${topic} · not yet available`,
      body: `AI Engineering: From Fundamentals to Intelligent Systems, Volume ${v}: ${topic}\nLessons, in teaching order: ${ids}\n\nNo PDF exists yet. When it does, upload it into Textbooks (PDF), named like "Vol ${v} v1.0 — ${topic} (Claude)" or "(ChatGPT)". When you've annotated it, upload the annotated copy as its own item ("… annotated"), so the original is never replaced.`,
    }),
  );
  AIEA.resources.forEach(([grp, name, url], i) => note("aiea-n-res" + String(i + 1).padStart(2, "0"), { kind: "link", tag: "reading", title: `${name} · ${grp}`, body: "Suggested reference, not required reading.", url }));
  AIEA.milestones.forEach(([date, title], i) =>
    note("aiea-n-proj" + String(i + 1).padStart(2, "0"), { kind: "note", tag: "project", title: `Project ${i + 1}: ${title}`, body: `Suggested date: ${fmtDate(date)}\n\nBrief, files and what you built go here.` }),
  );
  return { course, todos, notes };
}
let busy = false;
async function importAiea() {
  if (busy) return;
  busy = true;
  render();
  try {
    ensureSkills();
    const { course, todos, notes } = buildOps();
    await hub.batchColl("courses", [["set", CID, course]]);
    if (todos.length) await hub.batchColl("todos", todos);
    if (notes.length) await hub.batchColl("snotes", notes);
    toast(`AI Engineering Academy added · ${todos.length} new calendar items, ${notes.length} new notes`);
  } catch (e) {
    console.error(e);
    toast("Couldn't add the course. Check your connection and try again.");
  }
  busy = false;
  setTimeout(render, 400);
}
// counts what is really saved, so the box never claims more than is there
function check() {
  const c = S.courses.find((x) => x.id === CID);
  if (!c) return null;
  const ids = new Set(AIEA.lessons.map((l) => l.id)),
    mods = (c.modules || []).filter((m) => ids.has(m.id)),
    sess = S.todos.filter((t) => t.id.startsWith("aiea-s-")),
    ms = S.todos.filter((t) => t.id.startsWith("aiea-m-")),
    ns = S.snotes.filter((n) => n.course === CID),
    pdfs = ns.filter((n) => n.tag === "textbook" && ((n.kind === "link" && n.url) || n.fileId || (Array.isArray(n.files) && n.files.length)));
  return {
    lessons: mods.length,
    done: mods.filter((m) => m.done).length,
    sessions: sess.length,
    sessDone: sess.filter((t) => t.done).length,
    milestones: ms.length,
    skills: (c.skills || []).length,
    notes: ns.length,
    pdfs: pdfs.length,
    ok: mods.length === 48 && sess.length === 57 && ms.length === 10 && (c.skills || []).length >= 5,
    next: sess.filter((t) => !t.done && t.date >= todayKey()).sort((a, b) => a.date.localeCompare(b.date))[0],
  };
}
let fixed = false;
function migrate() {
  const c = S.courses.find((x) => x.id === CID);
  if (fixed || !c || !hub.db) return;
  fixed = true;
  if (JSON.stringify(c.noteTags) !== JSON.stringify(GROUPS_DB)) hub.batchColl("courses", [["set", CID, { ...strip(c), noteTags: GROUPS_DB }]]).catch(console.error);
  const ops = [];
  S.snotes.forEach((n) => {
    if (n.course !== CID || !/add it here as a link|its PDF link is added/.test(n.body || "")) return;
    const body = n.body
      .replace(/A volume is only a real file once its PDF link is added; until then it is marked "not yet available"\./, 'A volume only counts as available once its PDF is uploaded here (Upload PDF / file); until then it is marked "not yet available".')
      .replace(/When it does, add it here as a link in Textbooks \(PDF\), named like ("[^"]+") or "\(ChatGPT\)", and keep the annotated copy you write on\./, 'When it does, upload it into Textbooks (PDF), named like $1 or "(ChatGPT)". When you\'ve annotated it, upload the annotated copy as its own item ("… annotated"), so the original is never replaced.');
    if (body !== n.body) ops.push(["set", n.id, { ...strip(n), body }]);
  });
  if (ops.length) hub.batchColl("snotes", ops);
}
function render() {
  migrate();
  const box = $("#aiea-box");
  if (!box) return;
  const v = check();
  if (!v) {
    box.innerHTML = `<div class="sp-txt"><b>AI Engineering Academy</b><span class="small muted">From Fundamentals to Intelligent Systems · 48 lessons, 57 sessions (Tue/Thu/Sat, 90 min) from 1 Dec to 10 Apr, 10 projects, textbook volumes and reference links. Adds to what you already have; nothing is replaced.</span></div><span class="sp-act"><button class="btn sm primary" type="button" data-aiea="add" ${busy ? "disabled" : ""}>${busy ? "Adding…" : "Add to Daybook"}</button></span>`;
    return;
  }
  box.innerHTML = `<div class="sp-txt"><b>AI Engineering Academy</b><span class="small muted">${v.done}/${v.lessons} lessons done · ${v.sessDone}/${v.sessions} sessions · ${v.milestones} projects · ${v.pdfs ? `${v.pdfs} textbook PDF${v.pdfs === 1 ? "" : "s"}` : "no textbook PDF yet"}${v.next ? ` · next: ${esc(fmtDate(v.next.date))}, ${esc(v.next.title)}` : ""}</span>${
    v.ok ? "" : `<span class="small warn-t">Some parts are missing (${v.lessons}/48 lessons, ${v.sessions}/57 sessions, ${v.milestones}/10 projects). Tap "Fix missing parts".</span>`
  }</div><span class="sp-act"><a class="btn sm" href="#study-plan">Study plan</a><button class="btn sm" type="button" data-aiea="notes">Materials</button><button class="btn sm primary" type="button" data-aiea="upd">Paste class update</button>${v.ok ? "" : `<button class="btn sm" type="button" data-aiea="add">Fix missing parts</button>`}</span>`;
}

// ---------- class updates: the same small format from either tutor
const TEMPLATE = `At the end of each class, give me a "Daybook class update" as JSON only, in this shape:
{
  "course": "ai-engineering-academy",
  "tutor": "ChatGPT",
  "lesson": "L36",
  "date": "2026-12-03",
  "status": "complete | in progress | introduced | needs review",
  "minutes": 90,
  "notes": "After-class notes: what we actually discussed, my questions, misconceptions cleared up, key takeaways",
  "practice": "Practice workbook questions and challenges",
  "solutions": "Worked solutions, kept separate",
  "realworld": "AI in the Real World: item, source, date, why it matters, a reflection question",
  "evidence": "What I showed I can do",
  "next": "Next action",
  "links": [{ "title": "…", "url": "https://…" }]
}
Use "complete" only when I've shown I understand the lesson. Leave "minutes" out if the real time isn't known.`;
function parseUpdates(txt) {
  const s = txt.replace(/```(?:json)?/gi, "").trim(),
    o = s.indexOf("{"),
    q = s.indexOf("["),
    arr = q >= 0 && (o < 0 || q < o),
    j = JSON.parse(arr ? s.slice(q, s.lastIndexOf("]") + 1) : s.slice(o, s.lastIndexOf("}") + 1));
  return Array.isArray(j) ? j : j.updates || [j];
}
async function applyUpdates(list) {
  const c = S.courses.find((x) => x.id === CID);
  if (!c) throw new Error("Add the course first");
  const lids = new Set(AIEA.lessons.map((l) => l.id)),
    mods = (c.modules || []).map((m) => ({ ...m })),
    notes = [],
    todos = [],
    time = [];
  let doneN = 0;
  for (const u of list) {
    const lid = String(u.lesson || "").toUpperCase().trim(),
      date = /^\d{4}-\d\d-\d\d$/.test(u.date || "") ? u.date : todayKey(),
      tutor = String(u.tutor || "Tutor").trim(),
      tk = tutor.toLowerCase().replace(/[^a-z0-9]+/g, ""),
      st = String(u.status || "").toLowerCase().trim();
    if (!lids.has(lid)) throw new Error(`Unknown lesson "${u.lesson}". Use L01–L48.`);
    const lt = AIEA.lessons.find((l) => l.id === lid).title,
      base = `aiea-u-${lid}-${date.replace(/-/g, "")}-${tk}`,
      head = `${lt}\n${fmtDate(date)} · ${tutor} · status: ${st || "not given"}${u.minutes ? ` · ${u.minutes} min` : ""}`;
    const add = (part, tag, label, body) =>
      body && notes.push(["set", `${base}-${part}`, { course: CID, subj: "", kind: "note", url: "", tag, title: `${lid} ${label} · ${fmtDate(date)} (${tutor})`, body: `${head}\n\n${body}`, createdAt: nowISO(), updatedAt: nowISO() }]);
    add("notes", "classnotes", "after-class notes", [u.notes, u.evidence && "What I showed: " + u.evidence, u.next && "Next: " + u.next].filter(Boolean).join("\n\n") || (st ? "Status update only." : ""));
    add("practice", "workbook", "practice workbook", u.practice);
    add("solutions", "solutions", "worked solutions", u.solutions);
    add("realworld", "realworld", "AI in the Real World", u.realworld);
    (u.links || []).forEach((l, i) => l && l.url && notes.push(["set", `${base}-link${i + 1}`, { course: CID, subj: "", kind: "link", tag: /\.pdf($|\?)/i.test(l.url) ? "textbook" : "reading", title: l.title || l.url, body: `${lid} · ${fmtDate(date)} (${tutor})`, url: l.url, createdAt: nowISO(), updatedAt: nowISO() }]));
    // time: one record per class and tutor, replaced on re-import, never added up twice
    if (+u.minutes > 0) {
      const end = new Date(date + "T12:00:00"),
        start = new Date(end.getTime() - +u.minutes * 60000);
      time.push(["set", base, { start: start.toISOString(), end: end.toISOString(), mins: +u.minutes, date, type: "course", ref: CID, label: `${lid} · ${lt}`, via: "manual", mod: lid }]);
    }
    // a lesson is ticked only when the update says it's complete; a completed lesson is never un-ticked
    if (st === "complete" || st === "completed" || st === "done") {
      const m = mods.find((x) => x.id === lid);
      if (m && !m.done) {
        m.done = true;
        m.doneAt = new Date(date + "T12:00:00").toISOString();
        doneN++;
      }
    }
    const sess = S.todos.find((t) => t.id === sessId(date) && t.mod === lid);
    if (sess && !sess.done) todos.push(["set", sess.id, { ...strip(sess), done: true, doneAt: nowISO() }]);
  }
  if (notes.length) await hub.batchColl("snotes", notes);
  if (time.length) await hub.batchColl("time", time);
  if (todos.length) await hub.batchColl("todos", todos);
  if (doneN) await hub.batchColl("courses", [["set", CID, { ...strip(c), modules: mods }]]);
  return { notes: notes.length, time: time.length, done: doneN, sessions: todos.length };
}
function openUpd() {
  let d = $("#aiea-dlg");
  if (!d) {
    d = document.createElement("dialog");
    d.id = "aiea-dlg";
    d.className = "xdlg";
    document.body.append(d);
  }
  d.innerHTML = `<form class="dlg" method="dialog" onsubmit="return false"><h2 style="margin:0 0 4px">Paste class update</h2><p class="small muted" style="margin:0 0 8px">From ChatGPT or Claude. Notes, workbook, solutions and real-world items go into the course folder; real minutes are logged; the lesson is ticked only if the status is "complete".</p><textarea id="aiea-txt" class="inp" rows="10" placeholder='{ "lesson": "L36", "date": "2026-12-03", "status": "introduced", … }'></textarea><p class="small" id="aiea-msg" style="margin:6px 0 0"></p><div class="dlg-foot" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><button class="btn sm" type="button" data-aiea="tpl">Copy the format for the tutor</button><span style="flex:1"></span><button class="btn sm" type="button" data-aiea="close">Close</button><button class="btn sm primary" type="button" data-aiea="apply">Add update</button></div></form>`;
  d.showModal();
  $("#aiea-txt").focus();
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest && e.target.closest("[data-aiea]");
  if (!b) return;
  const a = b.dataset.aiea;
  if (a === "add") importAiea();
  else if (a === "notes") {
    S.noteSpace = "self";
    S.noteSubj = "c:" + CID;
    S.noteEdit = null;
    location.hash = "#study-selfnotes";
  } else if (a === "upd") openUpd();
  else if (a === "close") $("#aiea-dlg").close();
  else if (a === "tpl") {
    try {
      await navigator.clipboard.writeText(TEMPLATE);
      toast("Copied. Paste it to the tutor once.");
    } catch {
      $("#aiea-txt").value = TEMPLATE;
    }
  } else if (a === "apply") {
    const msg = $("#aiea-msg");
    try {
      const r = await applyUpdates(parseUpdates($("#aiea-txt").value));
      msg.className = "small ok-t";
      msg.textContent = `Added ${r.notes} note${r.notes === 1 ? "" : "s"}${r.time ? `, logged time for ${r.time} class${r.time === 1 ? "" : "es"}` : ""}${r.done ? `, ticked ${r.done} lesson${r.done === 1 ? "" : "s"}` : ""}${r.sessions ? `, ticked ${r.sessions} session${r.sessions === 1 ? "" : "s"}` : ""}.`;
      toast("Class update added");
    } catch (err) {
      msg.className = "small warn-t";
      msg.textContent = err instanceof SyntaxError ? "That isn't valid JSON. Paste only the update block." : err.message;
    }
  }
});
Object.defineProperties(hub, {
  renderAiea: { get: () => render, enumerable: true },
  aieaCheck: { get: () => check, enumerable: true },
  isAiea: { get: () => isAiea, enumerable: true },
});
export { CID as AIEA_ID };
