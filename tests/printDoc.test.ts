import test from "node:test";
import assert from "node:assert/strict";
import { emailHtml, facts, isEmailType, isPrintType, textBlocks, type PrintDoc } from "../src/lib/printDoc";
import { amountToWords } from "../src/lib/amountToWords";

process.env.DATABASE_URL ||= "postgresql://x";
process.env.JWT_SECRET ||= "a-test-secret-that-is-long-enough-0123456789";

const doc: PrintDoc = {
  title: "Invoice", number: "INV-1", date: "2026-12-28", company: { name: "Fab & Co", trn: null, address: null, contact: "", headerImageUrl: null, footerImageUrl: null }, signatures: [],
  blocks: [{ kind: "table", columns: [{ label: "Work" }, { label: "Amount", number: true }], rows: [["<img src=x onerror=1>", "10.00"]], totals: [["Total", "10.00"]] }, { kind: "photos", heading: "Photos", photos: [{ name: "a", url: "/api/v1/files?key=secret" }] }],
};

test("what people typed can't become markup in an email", () => {
  const html = emailHtml("Hello <script>alert(1)</script>\nSecond line", doc);
  assert.ok(!/<script|<img/.test(html));
  assert.match(html, /<br>Second line/);
  assert.match(html, /Fab &#38; Co/);
});

test("links to stored files stay out of emails", () => assert.ok(!emailHtml("Hi", doc).includes("/api/v1/files")));

test("empty details are left out", () => {
  assert.deepEqual(facts(["A", "x"], ["B", null], ["C", ""], ["D", 0]), { kind: "facts", facts: [["A", "x"], ["D", "0"]] });
  assert.deepEqual(textBlocks(["A", "  "], ["B", " y "]), [{ kind: "text", heading: "B", text: "y" }]);
});

test("only documents for clients can be emailed", () => {
  assert.ok(isPrintType("project-profit") && !isEmailType("project-profit"));
  assert.ok(isEmailType("quotation") && !isPrintType("__proto__"));
});

test("a sealed password opens again and shows any change", async () => {
  const { seal, unseal } = await import("../src/lib/secretBox");
  const sealed = seal("app password");
  assert.ok(!sealed.includes("app password"));
  assert.notEqual(sealed, seal("app password"));
  assert.equal(unseal(sealed), "app password");
  assert.throws(() => unseal(sealed.slice(0, -4) + "AAA="));
});

test("amounts in words", () => assert.equal(amountToWords(1470), "ONE THOUSAND FOUR HUNDRED SEVENTY DIRHAMS ONLY"));
