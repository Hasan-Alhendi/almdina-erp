(() => {
    "use strict";

    const root = window.AlmdinaDcoRecovery = window.AlmdinaDcoRecovery || Object.create(null);
    if (root.IndexedDb) return;

    const DATABASE_NAME = "almdina_erp_dco_recovery";
    const DATABASE_VERSION = 2;
    const DRAFT_STORE = "dco_recovery_drafts";
    const ASSET_STORE = "dco_recovery_assets";

    class RecoveryStorageError extends Error {
        constructor(code, message, cause = null) {
            super(message);
            this.name = "RecoveryStorageError";
            this.code = code;
            this.cause = cause;
        }
    }

    function errorCode(error, fallback = "storage_failure") {
        const name = String(error && error.name || "");
        if (name === "QuotaExceededError") return "quota_exceeded";
        if (name === "VersionError") return "unknown_schema";
        if (name === "DataError" || name === "DataCloneError") return "invalid_record";
        if (name === "TransactionInactiveError" || name === "AbortError") return "transaction_failure";
        if (name === "NotFoundError") return "schema_failure";
        return fallback;
    }

    function storageError(error, fallback, message) {
        if (error instanceof RecoveryStorageError) return error;
        if (error && typeof error.code === "string" && error.code.trim()) return error;
        return new RecoveryStorageError(errorCode(error, fallback), message, error || null);
    }

    function requestPromise(request, fallback = "transaction_failure") {
        return new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(storageError(
                request.error,
                fallback,
                "IndexedDB request failed"
            ));
        });
    }

    function ensureIndex(store, name, keyPath, options = {}) {
        if (!store.indexNames.contains(name)) store.createIndex(name, keyPath, options);
    }

    function installSchema(database, upgradeTransaction) {
        let drafts;
        if (!database.objectStoreNames.contains(DRAFT_STORE)) {
            drafts = database.createObjectStore(DRAFT_STORE, { keyPath: "storage_key" });
        } else {
            drafts = upgradeTransaction.objectStore(DRAFT_STORE);
        }
        ensureIndex(drafts, "namespace_key", "namespace_key");
        ensureIndex(drafts, "target_key", "target_key");
        ensureIndex(drafts, "captured_at", "captured_at");

        let assets;
        if (!database.objectStoreNames.contains(ASSET_STORE)) {
            assets = database.createObjectStore(ASSET_STORE, { keyPath: "storage_key" });
        } else {
            assets = upgradeTransaction.objectStore(ASSET_STORE);
        }
        ensureIndex(assets, "draft_key", "draft_key");
        ensureIndex(assets, "namespace_key", "namespace_key");
    }

    function createGateway(options = {}) {
        const indexedDb = options.indexedDB === undefined ? window.indexedDB : options.indexedDB;
        const cryptoImpl = options.crypto === undefined ? window.crypto : options.crypto;
        const TextEncoderImpl = options.TextEncoder || window.TextEncoder;
        let openPromise = null;

        function open() {
            if (!indexedDb || typeof indexedDb.open !== "function") {
                return Promise.reject(new RecoveryStorageError(
                    "api_unavailable",
                    "IndexedDB is unavailable"
                ));
            }
            if (openPromise) return openPromise;
            openPromise = new Promise((resolve, reject) => {
                let settled = false;
                const rejectOpen = (error) => {
                    if (settled) return;
                    settled = true;
                    openPromise = null;
                    reject(error);
                };
                let request;
                try {
                    request = indexedDb.open(DATABASE_NAME, DATABASE_VERSION);
                } catch (error) {
                    rejectOpen(storageError(error, "open_failure", "IndexedDB could not be opened"));
                    return;
                }
                request.onupgradeneeded = () => {
                    try {
                        installSchema(request.result, request.transaction);
                    } catch (error) {
                        try { request.transaction.abort(); } catch (abortError) { /* best effort */ }
                        rejectOpen(storageError(error, "schema_failure", "Recovery schema could not be installed"));
                    }
                };
                request.onsuccess = () => {
                    const database = request.result;
                    if (settled) {
                        database.close();
                        return;
                    }
                    settled = true;
                    database.onversionchange = () => {
                        database.close();
                        openPromise = null;
                    };
                    resolve(database);
                };
                request.onerror = () => {
                    rejectOpen(storageError(request.error, "open_failure", "IndexedDB open failed"));
                };
                request.onblocked = () => {
                    rejectOpen(new RecoveryStorageError(
                        "open_blocked",
                        "IndexedDB upgrade is blocked by another tab"
                    ));
                };
            });
            return openPromise;
        }

        async function transaction(storeNames, mode, operation) {
            const database = await open();
            return new Promise((resolve, reject) => {
                let tx;
                let result;
                let operationSettled = false;
                try {
                    tx = database.transaction(storeNames, mode);
                } catch (error) {
                    reject(storageError(error, "transaction_failure", "Recovery transaction could not start"));
                    return;
                }
                tx.oncomplete = () => {
                    if (operationSettled) resolve(result);
                    else reject(new RecoveryStorageError(
                        "transaction_failure",
                        "Recovery transaction completed before its operation"
                    ));
                };
                tx.onerror = () => reject(storageError(
                    tx.error,
                    "transaction_failure",
                    "Recovery transaction failed"
                ));
                tx.onabort = () => reject(storageError(
                    tx.error,
                    "transaction_failure",
                    "Recovery transaction was aborted"
                ));
                const stores = Object.fromEntries(
                    storeNames.map((name) => [name, tx.objectStore(name)])
                );
                try {
                    Promise.resolve(operation(stores, requestPromise, tx))
                        .then((value) => {
                            result = value;
                            operationSettled = true;
                        })
                        .catch((error) => {
                            try { tx.abort(); } catch (abortError) { /* already inactive */ }
                            reject(storageError(error, "transaction_failure", "Recovery operation failed"));
                        });
                } catch (error) {
                    try { tx.abort(); } catch (abortError) { /* already inactive */ }
                    reject(storageError(error, "transaction_failure", "Recovery operation failed"));
                }
            });
        }

        function digestHex(digest) {
            return Array.from(new Uint8Array(digest))
                .map((byte) => byte.toString(16).padStart(2, "0"))
                .join("");
        }

        function rotateRight(value, bits) {
            return (value >>> bits) | (value << (32 - bits));
        }

        function sha256Fallback(data) {
            const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
            const bitLength = bytes.length * 8;
            const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
            padded.set(bytes);
            padded[bytes.length] = 0x80;
            const view = new DataView(padded.buffer);
            view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000));
            view.setUint32(padded.length - 4, bitLength >>> 0);
            const roundConstants = new Uint32Array([
                0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
                0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
                0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
                0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
                0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
                0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
                0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
                0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
            ]);
            const hash = new Uint32Array([
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
            ]);
            const words = new Uint32Array(64);
            for (let offset = 0; offset < padded.length; offset += 64) {
                for (let index = 0; index < 16; index += 1) words[index] = view.getUint32(offset + index * 4);
                for (let index = 16; index < 64; index += 1) {
                    const sigma0 = rotateRight(words[index - 15], 7) ^ rotateRight(words[index - 15], 18) ^ (words[index - 15] >>> 3);
                    const sigma1 = rotateRight(words[index - 2], 17) ^ rotateRight(words[index - 2], 19) ^ (words[index - 2] >>> 10);
                    words[index] = (words[index - 16] + sigma0 + words[index - 7] + sigma1) >>> 0;
                }
                let a = hash[0];
                let b = hash[1];
                let c = hash[2];
                let d = hash[3];
                let e = hash[4];
                let f = hash[5];
                let g = hash[6];
                let h = hash[7];
                for (let index = 0; index < 64; index += 1) {
                    const sum1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
                    const choice = (e & f) ^ (~e & g);
                    const temp1 = (h + sum1 + choice + roundConstants[index] + words[index]) >>> 0;
                    const sum0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
                    const majority = (a & b) ^ (a & c) ^ (b & c);
                    const temp2 = (sum0 + majority) >>> 0;
                    h = g;
                    g = f;
                    f = e;
                    e = (d + temp1) >>> 0;
                    d = c;
                    c = b;
                    b = a;
                    a = (temp1 + temp2) >>> 0;
                }
                hash[0] = (hash[0] + a) >>> 0;
                hash[1] = (hash[1] + b) >>> 0;
                hash[2] = (hash[2] + c) >>> 0;
                hash[3] = (hash[3] + d) >>> 0;
                hash[4] = (hash[4] + e) >>> 0;
                hash[5] = (hash[5] + f) >>> 0;
                hash[6] = (hash[6] + g) >>> 0;
                hash[7] = (hash[7] + h) >>> 0;
            }
            return Array.from(hash, (value) => value.toString(16).padStart(8, "0")).join("");
        }

        async function sha256Bytes(value) {
            if (
                !cryptoImpl
                || !cryptoImpl.subtle
                || typeof cryptoImpl.subtle.digest !== "function"
            ) {
                return sha256Fallback(value);
            }
            let digest;
            try {
                digest = await cryptoImpl.subtle.digest("SHA-256", value);
            } catch (error) {
                throw storageError(error, "integrity_failure", "Recovery payload hash failed");
            }
            return digestHex(digest);
        }

        async function sha256(value) {
            if (typeof TextEncoderImpl !== "function") {
                throw new RecoveryStorageError("api_unavailable", "TextEncoder is unavailable");
            }
            return sha256Bytes(new TextEncoderImpl().encode(String(value)));
        }

        async function requestPersistence() {
            const storage = window.navigator && window.navigator.storage;
            if (!storage || typeof storage.persist !== "function") return false;
            try {
                return Boolean(await storage.persist());
            } catch (error) {
                return false;
            }
        }

        function randomUUID() {
            if (cryptoImpl && typeof cryptoImpl.randomUUID === "function") {
                return cryptoImpl.randomUUID();
            }
            if (!cryptoImpl || typeof cryptoImpl.getRandomValues !== "function") {
                throw new RecoveryStorageError(
                    "api_unavailable",
                    "Secure recovery identity generation is unavailable"
                );
            }
            const bytes = new Uint8Array(16);
            cryptoImpl.getRandomValues(bytes);
            bytes[6] = (bytes[6] & 0x0f) | 0x40;
            bytes[8] = (bytes[8] & 0x3f) | 0x80;
            const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
            return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
        }

        return Object.freeze({
            open,
            transaction,
            sha256,
            sha256Bytes,
            randomUUID,
            requestPersistence,
        });
    }

    root.IndexedDb = Object.freeze({
        DATABASE_NAME,
        DATABASE_VERSION,
        DRAFT_STORE,
        ASSET_STORE,
        RecoveryStorageError,
        errorCode,
        requestPromise,
        createGateway,
    });
})();
