import assert from "node:assert/strict";
import test from "node:test";
import { ProoflineClient } from "../dist/index.js";

function fixture(pages) {
  const client = new ProoflineClient({ token: "test-token" });
  const requests = [];
  client.exportReviews = async ({ query }) => {
    requests.push(query.cursor);
    const [rows, nextCursor] = pages[requests.length - 1];
    return {
      rows,
      nextCursor,
      version: 1,
      format: "ndjson",
      settledUntil: "2026-01-02T00:00:00Z",
      text: "raw page",
    };
  };
  return { client, requests };
}

const parameters = { path: {}, query: { cursor: "start" } };

test("only complete pages expose cursors, even for empty pages", async () => {
  const { client, requests } = fixture([
    [[{ id: 1 }, { id: 2 }, { id: 3 }], "a"],
    [[], "b"],
    [[{ id: 4 }, { id: 5 }], "c"],
    [[], null],
  ]);
  const options = { batchSize: 2 };
  const batches = client.iterExportBatches(parameters, options);
  const first = (await batches.next()).value;
  assert.deepEqual(first, {
    rows: [{ id: 1 }, { id: 2 }],
    version: 1,
    format: "ndjson",
    settledUntil: "2026-01-02T00:00:00Z",
  });
  options.batchSize = 1;
  const last = (await batches.next()).value;
  assert.deepEqual(last.rows, [{ id: 3 }]);
  assert.equal(last.nextCursor, "a");
  assert.deepEqual(requests, ["start"]);
  const rest = await Array.fromAsync(batches);
  assert.deepEqual(
    rest.map(({ rows, nextCursor }) => [rows, nextCursor]),
    [
      [[], "b"],
      [[{ id: 4 }, { id: 5 }], "c"],
      [[], null],
    ],
  );
  assert.deepEqual(requests, ["start", "a", "b", "c"]);
});

test("stopping mid-page never fetches the next page", async () => {
  const { client, requests } = fixture([[[{}, {}], "more"]]);
  const batches = client.iterExportBatches(parameters, { batchSize: 1 });
  await batches.next();
  await batches.return();
  assert.deepEqual(requests, ["start"]);
});

test("invalid batch sizes fail before any requests", async () => {
  const { client, requests } = fixture([]);
  for (const batchSize of [0, -1, 0.5, NaN, Infinity, 2 ** 53]) {
    const batches = client.iterExportBatches(parameters, { batchSize });
    await assert.rejects(batches.next(), /batchSize/);
  }
  assert.deepEqual(requests, []);
});

test("page limits and repeated cursor errors propagate", async () => {
  const { client } = fixture([[[{}], "a"], [[{}], "start"]]);
  const batches = client.iterExportBatches(parameters, {
    batchSize: 1,
    maxPages: 1,
  });
  assert.equal((await batches.next()).value.nextCursor, "a");
  await assert.rejects(batches.next(), {
    type: "urn:proofline:sdk:pagination-limit",
  });
  const repeat = client.iterExportBatches(parameters, { batchSize: 1 });
  await assert.rejects(repeat.next(), {
    type: "urn:proofline:sdk:invalid-pagination",
  });
});
