// Files (PDFs, slides, photos) kept inside Daybook. Firebase Storage needs the paid plan, so a file is split
// into pieces of about 600 KB, each saved as its own record. A copy is also kept on this device, so a file
// is only downloaded once per device and opens offline afterwards.
import { hub } from "./registry.js";
import { newId, nowISO } from "./core.js";

export const MAX_MB = 30;
const PIECE = 600 * 1024;

// ---------- copy on this device (IndexedDB)
const idb = () =>
  new Promise((ok, no) => {
    const r = indexedDB.open("daybook-files", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("f");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
async function local(op, id, v) {
  try {
    const d = await idb();
    return await new Promise((ok, no) => {
      const s = d.transaction("f", op === "get" ? "readonly" : "readwrite").objectStore("f"),
        r = op === "get" ? s.get(id) : op === "put" ? s.put(v, id) : s.delete(id);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  } catch {
    return undefined; // private browsing etc.: just skip the device copy
  }
}

const toB64 = (blob) =>
  new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] || "");
    r.onerror = () => no(r.error);
    r.readAsDataURL(blob);
  });
const fromB64 = (s) => {
  const bin = atob(s),
    u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
};

// returns the new file's id; onStep(done, total) reports progress
export async function uploadFile(file, onStep = () => {}) {
  if (!hub.db) throw new Error("Sign in first");
  if (file.size > MAX_MB * 1024 * 1024) throw new Error(`That file is ${(file.size / 1048576).toFixed(1)} MB. The limit is ${MAX_MB} MB.`);
  const id = "f" + newId(),
    n = Math.max(1, Math.ceil(file.size / PIECE));
  try {
    for (let i = 0; i < n; i++) {
      onStep(i, n);
      await hub.db.doc(`fchunks/${id}-${i}`).set({ f: id, i, d: await toB64(file.slice(i * PIECE, (i + 1) * PIECE)) });
    }
    // the file record is written last, so a half-finished upload never looks complete
    await hub.db.doc(`files/${id}`).set({ name: file.name, size: file.size, type: file.type || "application/octet-stream", pieces: n, createdAt: nowISO() });
  } catch (e) {
    for (let i = 0; i < n; i++) hub.db.doc(`fchunks/${id}-${i}`).delete().catch(() => {});
    throw e;
  }
  onStep(n, n);
  await local("put", id, file);
  return id;
}

export async function getFile(id, onStep = () => {}) {
  const have = await local("get", id);
  if (have) return have;
  const meta = await hub.db.doc(`files/${id}`).get();
  if (!meta.exists) throw new Error("This file isn't there any more.");
  const m = meta.data();
  let got = 0;
  const parts = await Promise.all(
    Array.from({ length: m.pieces }, (_, i) =>
      hub.db
        .doc(`fchunks/${id}-${i}`)
        .get()
        .then((s) => {
          onStep(++got, m.pieces);
          if (!s.exists) throw new Error("Part of this file is missing. Upload it again.");
          return fromB64(s.data().d);
        }),
    ),
  );
  const blob = new Blob(parts, { type: m.type });
  await local("put", id, blob);
  return blob;
}

export async function deleteFile(id) {
  await local("del", id);
  if (!hub.db) return;
  const meta = await hub.db.doc(`files/${id}`).get();
  const n = meta.exists ? meta.data().pieces || 0 : 0;
  await Promise.all(Array.from({ length: n }, (_, i) => hub.db.doc(`fchunks/${id}-${i}`).delete()));
  await hub.db.doc(`files/${id}`).delete();
}

export const fmtSize = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB");
