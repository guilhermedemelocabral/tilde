import { describe, expect, test } from "vitest";
import { iconFor, type SessionState } from "./icons";

const ALL: SessionState[] = ["working", "waiting", "shell", "interrupted", "offline"];

describe("iconFor", () => {
  test("each state has distinct class and label", () => {
    const classes = new Set(ALL.map((s) => iconFor(s).className));
    const labels = new Set(ALL.map((s) => iconFor(s).label));
    expect(classes.size).toBe(5);
    expect(labels.size).toBe(5);
  });

  test("labels match the brief", () => {
    expect(ALL.map((s) => iconFor(s).label)).toEqual([
      "Trabalhando",
      "Esperando você",
      "No shell",
      "Interrompida",
      "Sem conexão",
    ]);
  });

  test("working pulses", () => {
    expect(iconFor("working").className).toContain("pulse");
    for (const s of ALL.filter((x) => x !== "working")) {
      expect(iconFor(s).className).not.toContain("pulse");
    }
  });

  test("svg is 12 px static markup", () => {
    for (const s of ALL) {
      const { svg } = iconFor(s);
      expect(svg).toContain('width="12"');
      expect(svg).toContain('height="12"');
      expect(svg.startsWith("<svg")).toBe(true);
    }
  });

  // A forma, sem cor e sem movimento: os nomes dos elementos do SVG, em ordem.
  const shape = (svg: string): string[] => [...svg.matchAll(/<([a-z]+)\b/g)].map((m) => m[1]);

  test("waiting has its own shape: a disc with an exclamation cut out, not working's dot", () => {
    const waiting = iconFor("waiting").svg;
    const working = iconFor("working").svg;
    expect(waiting).toContain('fill-rule="evenodd"');
    expect(working).not.toContain("evenodd");
    expect(shape(waiting)).not.toEqual(shape(working));
  });

  test("every state has a distinct shape markup once colour classes are removed", () => {
    const bare = ALL.map((s) => iconFor(s).svg.replace(/\sclass="[^"]*"/g, ""));
    expect(new Set(bare).size).toBe(ALL.length);
  });

  test("interrupted uses the reload glyph and offline is dashed with a slash", () => {
    expect(iconFor("interrupted").svg).toContain("<path");
    expect(iconFor("interrupted").svg).not.toContain("<text");
    expect(iconFor("offline").svg).toContain("stroke-dasharray");
    expect(iconFor("offline").svg).toContain("<line");
  });
});
