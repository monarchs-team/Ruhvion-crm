import test from "node:test";
import assert from "node:assert/strict";
import { GENESIS_PREV_HASH, hashBlock, hashSnapshot, parseHashQuery, shortHash, verifyChain, type Snapshot, type StoredBlock } from "../src/lib/portfolio/chain";
import { summarizeDeal } from "../src/lib/portfolio/sync";

function buildChain(snapshots: Snapshot[]): StoredBlock[] {
  let prevHash = GENESIS_PREV_HASH;
  return snapshots.map((snapshot, blockIndex) => {
    const content = {
      portfolioId: "p1", blockIndex, stage: "QUOTATION", event: "Quotation created", entityType: "QUOTATION", entityId: `q${blockIndex}`,
      entityRef: `QTN-${blockIndex}`, actorName: "Asha", snapshot, recordedAt: new Date("2026-12-28T06:00:00Z"), prevHash,
    };
    const hash = hashBlock(content);
    prevHash = hash;
    return { ...content, contentHash: hashSnapshot(snapshot), hash };
  });
}
const headOf = (c: StoredBlock[]) => ({ headHash: c[c.length - 1].hash, blockCount: c.length });

test("An untouched chain verifies, whatever order the database returns the fields in", () => {
  const chain = buildChain([{ status: "DRAFT", total: "10.00" }, { status: "SENT", total: "10.00" }]);
  const reordered = chain.map((b) => ({ ...b, snapshot: Object.fromEntries(Object.entries(b.snapshot).reverse()) }));
  assert.deepEqual(verifyChain(reordered, headOf(chain)), { ok: true, brokenAt: null });
});

test("Changing, removing or renaming the author of a block breaks the chain at that block", () => {
  const chain = buildChain([{ total: "10.00" }, { total: "20.00" }, { total: "30.00" }]);
  const head = headOf(chain);
  const edit = (i: number, change: Partial<StoredBlock>) => chain.map((b, n) => (n === i ? { ...b, ...change } : b));
  assert.equal(verifyChain(edit(1, { snapshot: { total: "99.00" } }), head).brokenAt, 1);
  assert.equal(verifyChain(edit(2, { actorName: "Someone else" }), head).brokenAt, 2);
  assert.equal(verifyChain([chain[0], chain[2]], head).brokenAt, 1);
  assert.equal(verifyChain(chain.slice(0, 2), head).ok, false);
});

test("Short hashes are read back as a prefix of the full hash", () => {
  const { hash } = buildChain([{ status: "NEW" }])[0];
  assert.match(shortHash(hash), /^#[0-9A-F]{4}-[0-9A-F]{4}$/);
  assert.ok(hash.startsWith(parseHashQuery(shortHash(hash))!));
  assert.equal(parseHashQuery(hash), hash);
  assert.equal(parseHashQuery("Marina Heights"), null);
});

test("A PO sent back for revision returns the deal to estimation", () => {
  const at = new Date();
  const record = (stage: any, status: string) => ({ stage, status, createdAt: at });
  const base = [record("ENQUIRY", "ESTIMATED"), record("ESTIMATION", "REVISED")];
  assert.equal(summarizeDeal([...base, record("QUOTATION", "DRAFT"), record("PURCHASE_ORDER", "REVISED")]).stage, "ESTIMATION");
  const received = summarizeDeal([...base, record("QUOTATION", "CONFIRMED"), record("PURCHASE_ORDER", "RECEIVED")]);
  assert.deepEqual([received.stage, received.outcome], ["PURCHASE_ORDER", "WON"]);
});
