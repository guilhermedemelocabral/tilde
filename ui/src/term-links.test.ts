import { describe, expect, test } from "vitest";
import { loginReturnHint } from "./screen-links";
import { LINK_HINT, linkTitle } from "./term-links";

describe("linkTitle", () => {
  test("link comum: só como abrir", () => {
    expect(linkTitle("https://example.com/docs")).toBe(LINK_HINT);
    expect(linkTitle("https://auth.openai.com/codex/device")).toBe(LINK_HINT);
  });

  test("link de login que volta para a máquina da tarefa: como abrir e o aviso", () => {
    const url = "https://auth.openai.com/oauth/authorize?response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback";
    expect(linkTitle(url)).toBe(`${LINK_HINT}. ${loginReturnHint(url)}`);
    expect(linkTitle(url)).toContain("opção com código");
    const grok = "https://auth.x.ai/oauth2/authorize?response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A39221%2Fcallback";
    expect(linkTitle(grok)).toBe(`${LINK_HINT}. ${loginReturnHint(grok)}`);
    expect(linkTitle(grok)).not.toContain("código");
  });
});
