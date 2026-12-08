/** Shares a full-document translation lock between views bound to the same document. */
const locks = new WeakMap();
const translationWrites = new WeakSet();

/** Returns the record for a live document, without retaining closed documents. */
function getLock(document) {
    let record = locks.get(document);
    if (!record) {
        record = { owner: null, listeners: new Set() };
        locks.set(document, record);
    }
    return record;
}

/** Reports whether a document currently has a translation owner. */
export function isTranslationEditLocked(document) {
    return Boolean(document && locks.get(document)?.owner);
}

/** Notifies bound views when the owner acquires or releases the lock. */
export function observeTranslationEditLock(document, listener) {
    const { listeners } = getLock(document);
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Gives one task exclusive write access and returns an idempotent release callback. */
export function acquireTranslationEditLock(document) {
    if (!document) return () => {};
    const record = getLock(document);
    if (record.owner) return null;
    const owner = {};
    record.owner = owner;
    for (const listener of record.listeners) listener(true);
    return () => {
        if (record.owner !== owner) return;
        record.owner = null;
        for (const listener of record.listeners) listener(false);
    };
}

/** Allows a batch write or an authoritative load into a read-only rich view. */
export function allowTranslationWrite(transaction) {
    translationWrites.add(transaction);
    return transaction;
}

/** Identifies application-owned transactions allowed through the translation filter. */
export function isAllowedTranslationWrite(transaction) {
    return translationWrites.has(transaction);
}
