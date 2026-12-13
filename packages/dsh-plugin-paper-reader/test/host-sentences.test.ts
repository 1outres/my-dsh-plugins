import { describe, expect, it } from "vitest"
import { splitSentences } from "../src/host/parse/sentences"

describe("splitSentences", () => {
  it("splits ordinary sentences and keeps text verbatim", () => {
    expect(splitSentences("We propose a method. It is fast! Is it robust? Yes.")).toEqual([
      "We propose a method.",
      "It is fast!",
      "Is it robust?",
      "Yes.",
    ])
  })

  it.each([
    [
      "Prior work (e.g. reading aids) helps. Next.",
      ["Prior work (e.g. reading aids) helps.", "Next."],
    ],
    ["Smith et al. reported this. Next.", ["Smith et al. reported this.", "Next."]],
    ["As shown in Fig. 3 the gain holds. Next.", ["As shown in Fig. 3 the gain holds.", "Next."]],
    ["See Eq. 2 and Sec. 4 for details. Next.", ["See Eq. 2 and Sec. 4 for details.", "Next."]],
    ["We thank Y. Ochiai for comments. Next.", ["We thank Y. Ochiai for comments.", "Next."]],
    [
      "Accuracy rose to 93.5 percent with v1.2.3 of the tool. Next.",
      ["Accuracy rose to 93.5 percent with v1.2.3 of the tool.", "Next."],
    ],
    ["This holds [12, 14]. Next.", ["This holds [12, 14].", "Next."]],
    ["This holds (Smith et al., 2020). Next.", ["This holds (Smith et al., 2020).", "Next."]],
    [
      "Code is at https://example.org/a.b.c. Next.",
      ["Code is at https://example.org/a.b.c.", "Next."],
    ],
    ["Let $x = 1.5$ be fixed. Next.", ["Let $x = 1.5$ be fixed.", "Next."]],
    ["Call `f.g()` first. Next.", ["Call `f.g()` first.", "Next."]],
    ['They wrote "it works." Then we tested.', ['They wrote "it works."', "Then we tested."]],
    ["Really?! Yes.", ["Really?!", "Yes."]],
    ["Wait... and then it failed. Next.", ["Wait... and then it failed.", "Next."]],
    ["We compare A vs. B here. Next.", ["We compare A vs. B here.", "Next."]],
  ])("protects %s", (input, expected) => {
    expect(splitSentences(input)).toEqual(expected)
  })

  it("does not split on colons, semicolons, newlines, or lowercase continuations", () => {
    expect(splitSentences("Two parts: one; two\nthree. done here.")).toEqual([
      "Two parts: one; two three. done here.",
    ])
  })

  it("splits figure captions like body text", () => {
    expect(splitSentences("Figure 2: Overview of the system. Arrows show data flow.")).toEqual([
      "Figure 2: Overview of the system.",
      "Arrows show data flow.",
    ])
  })
})
