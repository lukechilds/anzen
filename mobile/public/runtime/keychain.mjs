// The emulator's stand-in for iCloud Keychain: where the wallet's keys are saved so that a new
// simulated phone can restore them. One store for every phone in a session, as every phone on
// one Apple Account shares a keychain. It can add, list and read; like the store on a real phone
// it has no way to replace or remove what is saved. Rust decides what a record means.
//
// Records are encrypted with a non-exportable key kept beside them, as device storage is. Same-
// origin scripts can still use that key; this is not the keychain's security.

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function committed(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error('Simulated keychain transaction aborted'));
    tx.onerror = () => {};
  });
}
const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });

export async function openKeychain(capability) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`anzen.simulated-keychain:${capability}`));
  const scope = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
  const opening = indexedDB.open('anzen-simulated-keychain-v1', 1);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore('keys', { keyPath: ['scope', 'name'] });
    opening.result.createObjectStore('metadata');
  };
  const db = await request(opening);
  // Two phones can open the store at once: whichever key is written first is the one both use.
  async function wrappingKey() {
    const read = db.transaction('metadata', 'readonly'), done = committed(read);
    const existing = await request(read.objectStore('metadata').get('key'));
    await done;
    if (existing) return existing;
    const made = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const tx = db.transaction('metadata', 'readwrite', { durability: 'strict' }), written = committed(tx);
    const store = tx.objectStore('metadata');
    const current = await request(store.get('key'));
    if (!current) store.add(made, 'key');
    await written;
    return current || made;
  }
  const key = await wrappingKey();
  const aad = name => encoder.encode(`anzen.simulated-keychain.v1:${scope}:${name}`);
  const valid = name => typeof name === 'string' && /^[a-f0-9]{64}$/.test(name);
  return {
    async execute(command) {
      if (command.method === 'list') {
        const tx = db.transaction('keys', 'readonly'), done = committed(tx);
        const saved = await request(tx.objectStore('keys').getAll(IDBKeyRange.bound([scope, ''], [scope, '￿'])));
        await done;
        return saved.map(({ name, saved_at }) => ({ name, saved_at }));
      }
      if (!valid(command.name)) throw new Error('Invalid saved key name');
      if (command.method === 'read') {
        const tx = db.transaction('keys', 'readonly'), done = committed(tx);
        const saved = await request(tx.objectStore('keys').get([scope, command.name]));
        await done;
        if (!saved) return null;
        return decoder.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: saved.iv, additionalData: aad(command.name) }, key, saved.ciphertext));
      }
      if (command.method === 'add') {
        if (typeof command.record !== 'string' || command.record.length > 64 * 1024) throw new Error('Invalid saved key');
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(command.name) }, key, encoder.encode(command.record));
        const tx = db.transaction('keys', 'readwrite', { durability: 'strict' }), done = committed(tx);
        const keys = tx.objectStore('keys');
        const [existing, all] = await Promise.all([
          request(keys.get([scope, command.name])),
          request(keys.getAll(IDBKeyRange.bound([scope, ''], [scope, '￿']))),
        ]);
        // A name that is already saved keeps what it has. Each new one is later than the last,
        // so "newest first" is the order they were saved in even within one second.
        if (!existing) {
          const latest = all.reduce((most, saved) => Math.max(most, saved.saved_at), 0);
          keys.add({ scope, name: command.name, iv, ciphertext, saved_at: Math.max(Math.floor(Date.now() / 1000), latest + 1) });
        }
        await done;
        return null;
      }
      throw new Error('Unsupported saved key operation');
    },
    close() { db.close(); },
  };
}
