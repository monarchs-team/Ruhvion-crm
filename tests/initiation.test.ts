import { test } from "node:test";
import assert from "node:assert/strict";
import { firstPlan, initiationText, materialsOf } from "../src/lib/initiation";
import { projectNext } from "../src/lib/projectStage";
import { addSpeech, isPhone, microphoneProblem, speechProblem, splitTranscript, withTranscript } from "../src/lib/voice";
import { scheduleProblem } from "../src/lib/schedule";

test("the material check lists the BOR without its labour", () => {
  const bor = [{ category: "PURCHASE", itemName: "Steel beam", unit: "NOS", qty: 12, duration: null }, { category: "LABOUR", itemName: "Welder", unit: "DAY", qty: 3, duration: "3 days" }];
  assert.deepEqual(materialsOf(bor), [{ name: "Steel beam", qty: 12, unit: "NOS", supply: "" }]);
  assert.equal(initiationText({ materials: [{ name: "Steel beam", qty: 12, unit: "NOS", supply: "BUY" }], otherMaterials: "Crane", labour: ["Ali, Welder"] }), "Materials:\n- Steel beam, 12 NOS: To buy\n- Also: Crane\nLabour:\n- Ali, Welder");
});

test("the first plan comes from the work order's lines and can be sent", () => {
  const plan = firstPlan(JSON.stringify([{ description: "Columns", completionDate: "2027-01-05" }, { description: "Deck", completionDate: "" }, { description: "" }]), "Villa", "2027-01-01", "2027-01-20");
  assert.deepEqual(plan.map((a) => [a.code, a.name, a.finishDate]), [["A-01", "Columns", "2027-01-05"], ["A-02", "Deck", "2027-01-20"]]);
  assert.equal(scheduleProblem(plan), null);
  assert.equal(scheduleProblem(firstPlan("written as text", "Villa", "", "")), null);
});

test("every project shows its next step only to the person who takes it", () => {
  const nobody = { lead: false, prepare: false, approve: false, accept: false, confirmPeople: false };
  const base = { status: "OPEN", readinessChecked: true, schedules: [] as { status: string }[], hasPeople: false, advanceMissing: false, peopleAsked: false };
  const next = (p: Partial<typeof base>, can: Partial<typeof nobody>) => projectNext({ ...base, ...p, can: { ...nobody, ...can } })?.label ?? null;
  assert.equal(next({ readinessChecked: false }, { lead: true }), "Check readiness");
  assert.equal(next({ schedules: [{ status: "PENDING_REVIEW" }] }, { prepare: true }), "Review the schedule");
  assert.equal(next({ schedules: [{ status: "PENDING_REVIEW" }] }, { lead: true }), null);
  assert.equal(next({ schedules: [{ status: "PENDING_APPROVAL" }] }, { approve: true }), "Approve the schedule");
  assert.equal(next({ schedules: [{ status: "ACTIVE" }] }, { lead: true }), "Ask for people");
  assert.equal(next({ schedules: [{ status: "ACTIVE" }], peopleAsked: true }, { lead: true }), null);
  assert.equal(next({ schedules: [{ status: "ACTIVE" }], peopleAsked: true }, { confirmPeople: true }), "Confirm the people");
  assert.equal(next({ schedules: [{ status: "ACTIVE" }], hasPeople: true, advanceMissing: true }, { lead: true }), null);
  assert.equal(next({ schedules: [{ status: "ACTIVE" }], hasPeople: true }, { lead: true }), "Start the work");
  assert.equal(next({ status: "COMPLETED" }, { lead: true }), null);
});

test("voice adds to the text and says why it fails", () => {
  assert.equal(addSpeech("Slab is ready. ", " Crane fits "), "Slab is ready. Crane fits");
  assert.equal(speechProblem("no-speech"), "");
  assert.match(speechProblem("network"), /Chrome/);
  assert.match(microphoneProblem("NotAllowedError"), /allow the microphone/);
  assert.equal(isPhone("Mozilla/5.0 (Linux; Android 14; Pixel) Mobile Safari"), true);
  assert.equal(isPhone("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), false);
});

test("a visit keeps the spoken words and the English text apart", () => {
  const saved = withTranscript("The slab is ready.", "ta", " தளம் தயார் ");
  assert.deepEqual(splitTranscript(saved), { description: "The slab is ready.", language: "ta", languageName: "Tamil (தமிழ்)", spoken: "தளம் தயார்" });
  assert.equal(withTranscript("Slab is ready.", "en", "Slab is ready."), "Slab is ready.");
  assert.equal(splitTranscript(withTranscript("Slab ready, crane fits.", "en", "slab ready crane fits")).spoken, "slab ready crane fits");
  assert.equal(splitTranscript("Clear\n\nSpoken in Hindi (हिन्दी): साफ").language, "hi");
  assert.equal(splitTranscript(null).description, "");
});
