import { withDateAttemptDate, convertAttemptDatesToDate } from "../attemptDateMigration.js";

describe("withDateAttemptDate", () => {
  it("converts an ISO string to a Date and keeps other fields", () => {
    const out = withDateAttemptDate({ id: "a", attempt_date: "2025-12-10T13:58:03.000Z", success: true });
    expect(out.attempt_date).toBeInstanceOf(Date);
    expect(out.attempt_date.toISOString()).toBe("2025-12-10T13:58:03.000Z");
    expect(out).toMatchObject({ id: "a", success: true });
  });

  it("leaves Dates, missing and unparseable values alone", () => {
    expect(withDateAttemptDate({ attempt_date: new Date() })).toBeNull();
    expect(withDateAttemptDate({ id: "x" })).toBeNull();
    expect(withDateAttemptDate({ attempt_date: "not a date" })).toBeNull();
    expect(withDateAttemptDate(null)).toBeNull();
  });
});

describe("convertAttemptDatesToDate", () => {
  it("updates only the string rows through a cursor", () => {
    const rows = [
      { id: "1", attempt_date: "2025-01-01T00:00:00.000Z" },
      { id: "2", attempt_date: new Date("2026-01-01T00:00:00.000Z") },
      { id: "3", attempt_date: "garbage" },
    ];
    const updates = [];
    let i = 0;
    const request = {};
    const transaction = { objectStore: () => ({ openCursor: () => request }) };
    convertAttemptDatesToDate(transaction);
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
    expect(updates[0].attempt_date).toBeInstanceOf(Date);
  });
});

describe("convertAttemptDatesToDate in a real upgrade", () => {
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
      store.put({ id: "old", attempt_date: "2025-12-30T18:25:52.000Z" });
      store.put({ id: "new", attempt_date: new Date("2026-12-13T17:08:43.000Z") });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    v1.close();

    const v2 = await new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 2);
      req.onupgradeneeded = (event) => convertAttemptDatesToDate(event.target.transaction);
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
