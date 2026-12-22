import { withStringAttemptDate, convertAttemptDatesToString } from "../attemptDateMigration.js";

describe("withStringAttemptDate", () => {
  it("converts a Date to an ISO string and keeps other fields", () => {
    const out = withStringAttemptDate({ id: "a", attempt_date: new Date("2025-12-10T13:58:03.000Z"), success: true });
    expect(out.attempt_date).toBe("2025-12-10T13:58:03.000Z");
    expect(out).toMatchObject({ id: "a", success: true });
  });

  it("leaves strings, missing and invalid Dates alone", () => {
    expect(withStringAttemptDate({ attempt_date: "2025-01-01T00:00:00.000Z" })).toBeNull();
    expect(withStringAttemptDate({ id: "x" })).toBeNull();
    expect(withStringAttemptDate({ attempt_date: new Date("nope") })).toBeNull();
    expect(withStringAttemptDate(null)).toBeNull();
  });
});

describe("convertAttemptDatesToString", () => {
  it("updates only the Date rows through a cursor", () => {
    const rows = [
      { id: "1", attempt_date: new Date("2025-01-01T00:00:00.000Z") },
      { id: "2", attempt_date: "2026-01-01T00:00:00.000Z" },
      { id: "3", attempt_date: "garbage" },
    ];
    const updates = [];
    let i = 0;
    const request = {};
    const transaction = { objectStore: () => ({ openCursor: () => request }) };
    convertAttemptDatesToString(transaction);
    const step = () => {
      const cursor = i < rows.length ? {
        value: rows[i],
        update: (v) => updates.push(v),
        continue: () => { i++; step(); },
      } : null;
      request.onsuccess({ target: { result: cursor } });
    };
    step();
    expect(updates).toHaveLength(1);
    expect(updates[0].id).toBe("1");
    expect(updates[0].attempt_date).toBe("2025-01-01T00:00:00.000Z");
  });
});

describe("convertAttemptDatesToString in a real upgrade", () => {
  it("fixes the by_attempt_date order after upgrading", async () => {
    const { indexedDB } = require("fake-indexeddb");
    const name = `attempt-date-migration-${Date.now()}`;

    const v1 = await new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore("attempts", { keyPath: "id" });
        store.createIndex("by_attempt_date", "attempt_date");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve, reject) => {
      const tx = v1.transaction("attempts", "readwrite");
      const store = tx.objectStore("attempts");
      store.put({ id: "old", attempt_date: new Date("2025-12-30T18:25:52.000Z") });
      store.put({ id: "new", attempt_date: "2026-12-13T17:08:43.000Z" });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    v1.close();

    const v2 = await new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 2);
      req.onupgradeneeded = (event) => convertAttemptDatesToString(event.target.transaction);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const newest = await new Promise((resolve) => {
      const req = v2.transaction("attempts").objectStore("attempts").index("by_attempt_date").openCursor(null, "prev");
      req.onsuccess = () => resolve(req.result.value);
    });
    v2.close();
    expect(newest.id).toBe("new");
  });
});
