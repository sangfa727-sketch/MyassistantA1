import test from "node:test";
import assert from "node:assert/strict";
import {
  CODING_DOMAINS,
  CODING_FOUNDATION_VERSION,
  getCodingDomain,
  getCodingTopic,
  listCodingDomains,
  searchCodingKnowledge,
  validateCodingFoundation,
} from "../lib/coding-foundation/index.mjs";

test("coding foundation covers the agreed domains", () => {
  assert.equal(CODING_FOUNDATION_VERSION, 1);
  assert.deepEqual(
    listCodingDomains().map((domain) => domain.id),
    ["languages", "frontend", "backend", "networking", "security", "engineering", "computer-systems", "data-engineering"],
  );
  for (const domain of listCodingDomains()) {
    assert.ok(domain.topicCount >= 3, `${domain.id} should have several topics`);
  }
});

test("knowledge base is structurally valid with unique ids", () => {
  assert.deepEqual(validateCodingFoundation(), []);
  const topicIds = CODING_DOMAINS.flatMap((domain) =>
    domain.topics.map((topic) => topic.id),
  );
  assert.equal(new Set(topicIds).size, topicIds.length);
});

test("validator reports broken knowledge entries", () => {
  const problems = validateCodingFoundation([
    {
      id: "broken",
      title: "Broken",
      summary: "Broken domain",
      topics: [{ id: "thin", title: "Thin", summary: "Thin", concepts: ["one"], pitfalls: [] }],
    },
  ]);
  assert.ok(problems.some((problem) => problem.includes("at least 3 concepts")));
  assert.ok(problems.some((problem) => problem.includes("at least 1 pitfall")));
});

test("domain and topic lookup", () => {
  assert.equal(getCodingDomain("backend")?.title, "Backend Engineering");
  assert.equal(getCodingDomain("nope"), null);
  const python = getCodingTopic("python");
  assert.equal(python.domainId, "languages");
  assert.ok(python.concepts.some((concept) => concept.includes("asyncio")));
  assert.equal(getCodingTopic("nope"), null);
});

test("keyword search finds relevant knowledge across domains", () => {
  const auth = searchCodingKnowledge("authentication password session");
  assert.ok(auth.length > 0);
  assert.equal(auth[0].topicId, "auth-security-backend");

  const ui = searchCodingKnowledge("ui ux design touch targets");
  assert.ok(ui.some((hit) => hit.topicId === "ui-ux-design"));

  const net = searchCodingKnowledge("dns tcp http tls");
  assert.ok(net.some((hit) => hit.domainId === "networking"));

  assert.deepEqual(searchCodingKnowledge(""), []);
  assert.deepEqual(searchCodingKnowledge("zzzzqqqq"), []);
  assert.ok(searchCodingKnowledge("database", 2).length <= 2);
});

test("every topic teaches concepts and pitfalls, not just titles", () => {
  for (const domain of CODING_DOMAINS) {
    for (const topic of domain.topics) {
      assert.ok(topic.summary.length > 40, topic.id);
      assert.ok(topic.concepts.length >= 3, topic.id);
      assert.ok(topic.pitfalls.length >= 1, topic.id);
    }
  }
});
