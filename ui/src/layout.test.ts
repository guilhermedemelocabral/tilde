import { describe, expect, test } from "vitest";
import { PromptGate } from "./layout";

describe("PromptGate", () => {
  test("reopens only while the screen still wants the token", () => {
    const g = new PromptGate();
    expect(g.shouldReopen()).toBe(false);

    g.request();
    expect(g.shouldReopen()).toBe(true);

    // hide(): release() antes do close(), então o fechamento não reabre.
    g.release();
    expect(g.shouldReopen()).toBe(false);
  });
});
