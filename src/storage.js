const DB_NAME = "ares-local-workspace";
const DB_VERSION = 5;
const STORES = ["projects", "notes", "ai-conversations", "memories", "experiences", "code-files", "code-proposals", "code-revisions"];

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in globalThis)) {
      reject(new Error("IndexedDB nie je v tomto prehliadači dostupné."));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const storeName of STORES) {
        if (!db.objectStoreNames.contains(storeName)) {
          const store = db.createObjectStore(storeName, { keyPath: "id" });
          store.createIndex("updatedAt", "updatedAt");
        }
      }
    };
    let blocked = false;
    request.onsuccess = () => {
      if (blocked) {
        request.result.close();
        return;
      }
      resolve(request.result);
    };
    request.onerror = () => reject(request.error || new Error("Databázu sa nepodarilo otvoriť."));
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Aktualizáciu databázy blokuje iná otvorená karta ARES. Zavri ostatné karty ARES a skús to znova."));
    };
  });
}

async function transact(storeName, mode, operation) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    let result;
    try {
      result = operation(store);
    } catch (error) {
      db.close();
      reject(error);
      return;
    }
    transaction.oncomplete = () => { db.close(); resolve(result?.result ?? result); };
    transaction.onerror = () => { db.close(); reject(transaction.error || new Error("Operácia databázy zlyhala.")); };
    transaction.onabort = () => { db.close(); reject(transaction.error || new Error("Operácia databázy bola prerušená.")); };
  });
}

export async function listRecords(storeName) {
  if (!STORES.includes(storeName)) throw new Error("Neznámy typ záznamu.");
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const request = tx.objectStore(storeName).getAll();
    let records = [];
    request.onsuccess = () => { records = request.result; };
    request.onerror = () => { db.close(); reject(request.error || new Error("Záznamy sa nepodarilo načítať.")); };
    tx.oncomplete = () => {
      db.close();
      resolve(records.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)));
    };
    tx.onerror = () => { db.close(); reject(tx.error || new Error("Čítanie databázy zlyhalo.")); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error("Čítanie databázy bolo prerušené.")); };
  });
}

export async function saveRecord(storeName, record) {
  if (!STORES.includes(storeName)) throw new Error("Neznámy typ záznamu.");
  if (!record?.id || !record?.title) throw new Error("Záznam potrebuje ID a názov.");
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(record);
    tx.oncomplete = () => { db.close(); resolve(record); };
    tx.onerror = () => { db.close(); reject(tx.error || new Error("Záznam sa nepodarilo uložiť.")); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error("Ukladanie bolo prerušené.")); };
  });
}

export async function deleteRecord(storeName, id) {
  if (!STORES.includes(storeName)) throw new Error("Neznámy typ záznamu.");
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = () => { db.close(); resolve(true); };
    tx.onerror = () => { db.close(); reject(tx.error || new Error("Mazanie záznamu zlyhalo.")); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error("Mazanie záznamu bolo prerušené.")); };
  });
}

export async function requestPersistentStorage() {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) {
    return { supported: false, persisted: false };
  }
  try {
    const alreadyPersistent = await navigator.storage.persisted?.();
    const persisted = alreadyPersistent || await navigator.storage.persist();
    return { supported: true, persisted: Boolean(persisted) };
  } catch {
    return { supported: true, persisted: false };
  }
}

export async function loadAIConversation() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("ai-conversations", "readonly");
    const request = tx.objectStore("ai-conversations").get("main");
    let messages = [];
    request.onsuccess = () => {
      const stored = request.result?.messages;
      if (Array.isArray(stored)) messages = stored;
    };
    tx.oncomplete = () => { db.close(); resolve(messages); };
    tx.onerror = () => { db.close(); reject(tx.error || new Error("Históriu rozhovoru sa nepodarilo načítať.")); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error("Načítanie histórie bolo prerušené.")); };
  });
}

export async function saveAIConversation(messages) {
  const safeMessages = (Array.isArray(messages) ? messages : [])
    .filter((message) => message && ["user", "assistant"].includes(message.role) && typeof message.content === "string")
    .slice(-8)
    .map((message) => ({ role: message.role, content: message.content.slice(0, 4000) }));
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("ai-conversations", "readwrite");
    tx.objectStore("ai-conversations").put({ id: "main", messages: safeMessages, updatedAt: Date.now() });
    tx.oncomplete = () => { db.close(); resolve(safeMessages); };
    tx.onerror = () => { db.close(); reject(tx.error || new Error("Históriu rozhovoru sa nepodarilo uložiť.")); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error("Ukladanie histórie bolo prerušené.")); };
  });
}

export async function clearAIConversation() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("ai-conversations", "readwrite");
    tx.objectStore("ai-conversations").delete("main");
    tx.oncomplete = () => { db.close(); resolve(true); };
    tx.onerror = () => { db.close(); reject(tx.error || new Error("Históriu rozhovoru sa nepodarilo vymazať.")); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error("Vymazanie histórie bolo prerušené.")); };
  });
}

export async function getWorkspaceCounts() {
  const [projects, notes, memories, experiences] = await Promise.all([listRecords("projects"), listRecords("notes"), listRecords("memories"), listRecords("experiences")]);
  return { projects: projects.length, notes: notes.length, memories: memories.length, experiences: experiences.length };
}