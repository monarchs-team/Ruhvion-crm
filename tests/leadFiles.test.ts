import test from "node:test";
import assert from "node:assert/strict";
import { leadFiles, withLeadFiles } from "../src/lib/leadFiles";

const plan = { name: "plan.pdf", url: "/api/v1/files?key=a" };
const photo = { name: "photo, site.jpg", url: "/api/v1/files?key=b" };

test("files added at the confirm step join the files of the lead", () => {
  const saved = withLeadFiles({ attachmentDocs: JSON.stringify([plan]), attachmentNames: "plan.pdf" }, [photo]);
  assert.deepEqual(leadFiles(saved), [plan, photo]);
  assert.equal(saved.attachmentNames!.split(",").length, 2);
});

test("a lead with only file names keeps them", () => {
  assert.deepEqual(leadFiles({ attachmentNames: "a.pdf, b.pdf" }).map((f) => f.name), ["a.pdf", "b.pdf"]);
  assert.deepEqual(leadFiles(withLeadFiles({ attachmentNames: "a.pdf" }, [plan])).map((f) => f.name), ["a.pdf", "plan.pdf"]);
  assert.deepEqual(withLeadFiles({}, []), { attachmentDocs: null, attachmentNames: null });
});
