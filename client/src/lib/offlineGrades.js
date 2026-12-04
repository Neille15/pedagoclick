let connection;

function database() {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("pedagoclick-offline", 2);
    request.onupgradeneeded = ({ oldVersion }) => {
      if (oldVersion === 0) {
        request.result.createObjectStore("snapshots");
        request.result.createObjectStore("drafts", { keyPath: "id" }).createIndex("user", "user");
      }
      request.result.createObjectStore("keys");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return connection;
}

async function store(name, mode, run) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode, mode === "readwrite" ? { durability: "strict" } : {});
    const request = run(tx.objectStore(name));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function account(token) {
  try {
    const data = JSON.parse(atob(token.split(".")[1].replaceAll("-", "+").replaceAll("_", "/")));
    if (typeof data.sub === "string" && Number.isFinite(data.exp)) return data;
  } catch { /* Offline support requires an authenticated session. */ }
  return null;
}

async function sessionKey(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function snapshotKey(token) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`pedagoclick-snapshot/${token}`));
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function encrypt(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(value)),
  );
  return { iv, data };
}

async function decrypt(key, envelope) {
  const value = await crypto.subtle.decrypt({ name: "AES-GCM", iv: envelope.iv }, key, envelope.data);
  return JSON.parse(new TextDecoder().decode(value));
}

async function draftKey(user) {
  const existing = await store("keys", "readonly", (keys) => keys.get(user));
  if (existing) return existing;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  try {
    await store("keys", "readwrite", (keys) => keys.add(key, user));
    return key;
  } catch (error) {
    if (error.name !== "ConstraintError") throw error;
    return store("keys", "readonly", (keys) => keys.get(user));
  }
}

async function storeDraft(entry, add = false) {
  const { id, user, ...privateData } = entry;
  const envelope = await encrypt(await draftKey(user), privateData);
  return store("drafts", "readwrite", (items) => add
    ? items.add({ id, user, ...envelope }) : items.put({ id, user, ...envelope }));
}

async function readSnapshot(token) {
  const auth = account(token);
  if (!auth || auth.exp * 1000 <= Date.now() || !globalThis.indexedDB || !globalThis.crypto?.subtle) return null;
  const key = await sessionKey(token);
  const snapshot = await store("snapshots", "readonly", (items) => items.get(key));
  if (snapshot?.expiry > Date.now()) return decrypt(await snapshotKey(token), snapshot);
  if (snapshot) await store("snapshots", "readwrite", (items) => items.delete(key));
  return null;
}

export async function forgetOfflineSession(token) {
  if (account(token) && globalThis.indexedDB && globalThis.crypto?.subtle) {
    const key = await sessionKey(token);
    await store("snapshots", "readwrite", (items) => items.delete(key));
  }
}

export async function prepareGradebook(api, token, assignmentId, termId) {
  const auth = account(token);
  if (!auth || !globalThis.crypto?.subtle || !globalThis.indexedDB) {
    throw new Error("Offline grade entry requires a signed-in browser on a secure connection.");
  }
  const options = { token, requirePrimary: true };
  const base = `/my-classes/${assignmentId}`;
  const [user, classes, terms, first] = await Promise.all([
    api("/auth/me", options), api("/my-classes", options), api(`${base}/terms`, options),
    api(`${base}/grades?termId=${termId}&page=1`, options),
  ]);
  if (!first.offlineSyncAvailable) throw new Error("Offline syncing is unavailable on this database.");
  if (!first.term.is_open) throw new Error("Choose an open grading period.");
  const book = { ...first };
  for (let page = 2; (page - 1) * first.limit < first.total; page++) {
    const next = await api(`${base}/grades?termId=${termId}&page=${page}`, options);
    book.students = [...book.students, ...next.students];
    book.scores = [...book.scores, ...next.scores];
    if (book.observations) book.observations = [...book.observations, ...next.observations];
  }
  const snapshot = await readSnapshot(token) ?? { terms: {}, books: {} };
  const key = await sessionKey(token);
  const expiry = Math.min(auth.exp * 1000, Date.now() + 24 * 60 * 60 * 1000);
  const envelope = await encrypt(await snapshotKey(token), {
    ...snapshot, user, expiry, classes,
    terms: { ...snapshot.terms, [assignmentId]: terms },
    books: { ...snapshot.books, [`${assignmentId}/${termId}`]: book },
  });
  await store("snapshots", "readwrite", (items) => items.put({ expiry, ...envelope }, key));
}

export async function offlineRead(path, token) {
  const snapshot = await readSnapshot(token);
  if (!snapshot) return undefined;
  if (path === "/auth/me") return snapshot.user;
  if (path === "/my-classes") return snapshot.classes;
  const [route, query] = path.split("?");
  const match = /^\/my-classes\/(\d+)\/(terms|grades)$/.exec(route);
  if (!match) return undefined;
  const [, assignment, kind] = match;
  if (kind === "terms") return snapshot.terms[assignment];
  const params = new URLSearchParams(query);
  const book = snapshot.books[`${assignment}/${params.get("termId")}`];
  if (!book) return undefined;
  const item = Number(params.get("itemId") ?? book.items[0]?.item_id);
  const search = (params.get("search") ?? "").toLowerCase();
  const entered = new Set((book.observations ?? book.scores)
    .filter((result) => result.item_id === item && (result.level ?? result.score) != null)
    .map((result) => result.student_number));
  const status = params.get("status") ?? "all";
  const students = book.students.filter((student) => {
    const name = `${student.first_name} ${student.last_name} ${student.student_number}`.toLowerCase();
    return name.includes(search) && (status === "all" || (status === "entered") === entered.has(student.student_number));
  });
  const page = Number(params.get("page") ?? 1);
  return { ...book, students: students.slice((page - 1) * book.limit, page * book.limit), total: students.length, page, offline: true };
}

export async function pendingGrades(token) {
  const auth = account(token);
  if (!auth || auth.exp * 1000 <= Date.now() || !globalThis.indexedDB) return [];
  const records = await store("drafts", "readonly", (items) => items.index("user").getAll(auth.sub));
  if (!records.length) return [];
  const key = await draftKey(auth.sub);
  return Promise.all(records.map(async ({ id, user, ...envelope }) => ({
    id, user, ...await decrypt(key, envelope),
  })));
}

export async function discardOfflineGrade(draft) {
  await store("drafts", "readwrite", (items) => items.delete(draft.id));
}

function retryable(error) {
  return !error.status || [502, 503, 504].includes(error.status);
}

async function markSynced(token, entry, result) {
  const snapshot = await readSnapshot(token);
  const book = snapshot?.books[`${entry.draft.assignmentId}/${entry.termId}`];
  if (!book || typeof result.revision !== "string") return;
  const key = book.observations ? "observations" : "scores";
  book[key] = [...book[key].filter((row) => row.item_id !== result.item_id ||
    row.student_number !== result.student_number), result];
  const envelope = await encrypt(await snapshotKey(token), snapshot);
  const keyId = await sessionKey(token);
  await store("snapshots", "readwrite", (items) => items.put({ expiry: snapshot.expiry, ...envelope }, keyId));
}

async function sendGrade(api, token, entry) {
  try {
    const result = await api("/grades/sync", { token, method: "POST", body: entry.draft });
    if (!result.pending) {
      await discardOfflineGrade(entry);
      await markSynced(token, entry, result).catch(() => {});
      window.dispatchEvent(new Event("pedagoclick:drafts-synced"));
    }
    return result;
  } catch (error) {
    if (retryable(error)) return { pending: true };
    if (error.status !== 401) {
      await storeDraft({ ...entry, error: error.message });
    }
    throw error;
  }
}

export async function savePreparedGrade(api, token, input, { termId, revision }) {
  const auth = account(token);
  const snapshot = await readSnapshot(token).catch(() => null);
  if (!snapshot?.books[`${input.assignmentId}/${termId}`]) {
    return api("/grades", { token, method: "PUT", body: input });
  }
  const slot = new TextEncoder().encode(`${auth.sub}/${input.assignmentId}/${input.itemId}/${input.studentNumber}`);
  const id = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", slot)),
    (byte) => byte.toString(16).padStart(2, "0")).join("");
  const entry = {
    id, user: auth.sub, termId,
    draft: { ...input, operationId: crypto.randomUUID(), expectedRevision: revision ?? "0" },
  };
  try {
    await storeDraft(entry, true);
  } catch (error) {
    if (error.name === "ConstraintError") throw new Error("This result already has a pending edit. Review it before saving again.", { cause: error });
    throw error;
  }
  return sendGrade(api, token, entry);
}

let syncing = false;

export async function syncPendingGrades(api, token) {
  if (syncing) return;
  syncing = true;
  try {
    const drafts = await pendingGrades(token);
    for (const entry of drafts) {
      if (entry.error) continue;
      try {
        const result = await sendGrade(api, token, entry);
        if (result.pending) break;
      } catch (error) {
        if (error.status === 401) break;
      }
    }
  } finally {
    syncing = false;
  }
}
