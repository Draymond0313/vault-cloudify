import test from "node:test";
import assert from "node:assert/strict";
import {
  applyLinkReplacements,
  findHtmlImageReferences,
  isImagePath,
  rewriteLinkReference,
} from "../src/links";

const URL = "https://example.com/images/test.png";

test("detects supported image extensions", () => {
  assert.equal(isImagePath("a/Pasted image.png"), true);
  assert.equal(isImagePath("a/photo.JPEG"), true);
  assert.equal(isImagePath("a/notes.md"), false);
  assert.equal(isImagePath("a/no-extension"), false);
});

test("converts wiki image embeds", () => {
  assert.equal(
    rewriteLinkReference("![[Pasted image 1.png]]", URL),
    `![Pasted image 1.png](${URL})`
  );
  assert.equal(
    rewriteLinkReference("![[image.png|300]]", URL),
    `![image.png|300](${URL})`
  );
  assert.equal(
    rewriteLinkReference("![[image.png|300x200]]", URL),
    `![image.png|300x200](${URL})`
  );
  assert.equal(
    rewriteLinkReference("![[image.png|alt text]]", URL),
    `![alt text](${URL})`
  );
});

test("converts wiki image links", () => {
  assert.equal(
    rewriteLinkReference("[[image.png]]", URL),
    `[image.png](${URL})`
  );
  assert.equal(
    rewriteLinkReference("[[image.png|click here]]", URL),
    `[click here](${URL})`
  );
});

test("updates Markdown image destinations and keeps alt/title", () => {
  assert.equal(
    rewriteLinkReference("![alt](Pasted%20image.png)", URL),
    `![alt](${URL})`
  );
  assert.equal(
    rewriteLinkReference("![](<Pasted image.png>)", URL),
    `![](${URL})` // angle brackets are dropped
  );
  assert.equal(
    rewriteLinkReference('![alt](image%20(1).png "title")', URL),
    `![alt](${URL} "title")`
  );
  assert.equal(
    rewriteLinkReference('![alt](<image (1).png> "title")', URL),
    `![alt](${URL} "title")`
  );
});

test("updates Markdown file links but keeps non-markdown input unchanged", () => {
  assert.equal(
    rewriteLinkReference("[photo](assets/photo.png)", URL),
    `[photo](${URL})`
  );
  assert.equal(rewriteLinkReference("plain text", URL), null);
});

test("finds HTML img src values and ignores code and unrelated attributes", () => {
  const content = [
    '<p><img src="images/a.png" width="100"></p>',
    '<img alt="x" src=\'images/b.png\' />',
    '<img src=images/c.png>',
    '<img data-src="images/ignored.png" src="images/d.png">',
    "`<img src=\"images/inline-code.png\">`",
    "```",
    '<img src="images/fenced-code.png">',
    "```",
  ].join("\n");
  const references = findHtmlImageReferences(content);
  assert.deepEqual(
    references.map((reference) => reference.src),
    ["images/a.png", "images/b.png", "images/c.png", "images/d.png"]
  );
  for (const reference of references) {
    assert.equal(
      content.slice(reference.start, reference.end),
      reference.src
    );
  }
});

test("applies ranges from the end and rejects stale content", () => {
  const content = "A ![[a.png]] B [[a.png|alias]]";
  const first = "![[a.png]]";
  const second = "[[a.png|alias]]";
  const firstStart = content.indexOf(first);
  const secondStart = content.indexOf(second);
  const replacements = [
    {
      start: firstStart,
      end: firstStart + first.length,
      original: first,
      replacement: `![a.png](${URL})`,
    },
    {
      start: secondStart,
      end: secondStart + second.length,
      original: second,
      replacement: `[alias](${URL})`,
    },
  ];
  const result = applyLinkReplacements(content, replacements);
  assert.equal(result.applied, 2);
  assert.equal(result.conflicts, 0);
  assert.equal(
    result.content,
    `A ![a.png](${URL}) B [alias](${URL})`
  );

  const stale = applyLinkReplacements(content.replace("B", "BB"), replacements);
  assert.equal(stale.applied, 0);
  assert.ok(stale.conflicts > 0);
  assert.ok(stale.content.startsWith("A "));
});
