import { describe, expect, test } from "vitest";
import { authorizedKeysLine } from "./pubkey";

// Os testes que executam o comando usam sh. O tsconfig da tela não tem os tipos do Node, então
// os módulos entram por import dinâmico com nome variável (só rodam no vitest, em Node).
const modName = (m: string) => `node:${m}`;
type Fs = { mkdirSync(p: string, o: { recursive: boolean }): void; mkdtempSync(p: string): string; writeFileSync(p: string, d: string): void; readFileSync(p: string, e: "utf8"): string; existsSync(p: string): boolean; rmSync(p: string, o: { recursive: boolean; force: boolean }): void };
type Cp = { execFileSync(f: string, a: string[], o: { env: Record<string, string>; encoding: "utf8"; stdio: "pipe" }): string };
type Os = { tmpdir(): string };
type Path = { join(...p: string[]): string };
interface Nodeish { fs: Fs; cp: Cp; os: Os; path: Path; env: Record<string, string> }

async function nodeish(): Promise<Nodeish> {
  const [fs, cp, os, path] = await Promise.all([
    import(/* @vite-ignore */ modName("fs")),
    import(/* @vite-ignore */ modName("child_process")),
    import(/* @vite-ignore */ modName("os")),
    import(/* @vite-ignore */ modName("path")),
  ]);
  const env = (globalThis as unknown as { process: { env: Record<string, string> } }).process.env;
  return { fs, cp, os, path, env };
}

// Roda a linha com sh num HOME temporário; devolve o conteúdo do authorized_keys (ou null se não existe).
async function runWithHome(line: string, initial: string | null): Promise<string | null> {
  const n = await nodeish();
  const home = n.fs.mkdtempSync(n.path.join(n.os.tmpdir(), "pier-ak-"));
  try {
    if (initial !== null) {
      n.fs.mkdirSync(n.path.join(home, ".ssh"), { recursive: true });
      n.fs.writeFileSync(n.path.join(home, ".ssh", "authorized_keys"), initial);
    }
    n.cp.execFileSync("sh", ["-c", line], { env: { ...n.env, HOME: home }, encoding: "utf8", stdio: "pipe" });
    const file = n.path.join(home, ".ssh", "authorized_keys");
    return n.fs.existsSync(file) ? n.fs.readFileSync(file, "utf8") : null;
  } finally {
    n.fs.rmSync(home, { recursive: true, force: true });
  }
}

const KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIabc pier@aparelho";
const BLOB = "AAAAC3NzaC1lZDI1NTE5AAAAIabc";

describe("authorizedKeysLine", () => {
  test("normal key gives the exact shell line", () => {
    expect(authorizedKeysLine(KEY)).toBe(
      String.raw`mkdir -p ~/.ssh && chmod 700 ~/.ssh && { awk -v t='ssh-ed25519' -v b='AAAAC3NzaC1lZDI1NTE5AAAAIabc' '{ for (i = 1; i < NF; i++) if ($i == t && $(i + 1) == b) found = 1 } END { exit !found }' ~/.ssh/authorized_keys 2>/dev/null || { [ -s ~/.ssh/authorized_keys ] && [ -n "$(tail -c1 ~/.ssh/authorized_keys)" ] && echo >> ~/.ssh/authorized_keys; echo 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIabc pier@aparelho' >> ~/.ssh/authorized_keys; }; } && chmod 600 ~/.ssh/authorized_keys`,
    );
  });

  test("a single quote in the comment is escaped for the shell", () => {
    const line = authorizedKeysLine("ssh-ed25519 AAAA it's-mine");
    expect(line).toContain(String.raw`'ssh-ed25519 AAAA it'\''s-mine'`);
    expect(line).not.toContain("it's");
  });

  // S7/D1: a chave já existe com opções na frente (from=...) e outro comentário: nada muda.
  test("chave já existe com from= e outro comentário: arquivo idêntico, byte a byte", async () => {
    const initial = `from="100.64.0.4" ssh-ed25519 ${BLOB} pier-celular\nssh-ed25519 AAAA outra\n`;
    const out = await runWithHome(authorizedKeysLine(KEY), initial);
    expect(out).toBe(initial);
  });

  test("chave já existe sem \\n final, com opções: não cola nem duplica", async () => {
    const initial = `no-pty ssh-ed25519 ${BLOB}`;
    const out = await runWithHome(authorizedKeysLine(KEY), initial);
    expect(out).toBe(initial);
  });

  test("mesmo tipo, blob diferente: acrescenta (não é a mesma chave)", async () => {
    const initial = "ssh-ed25519 AAAAOUTRA-chave-diferente outra\n";
    const out = await runWithHome(authorizedKeysLine(KEY), initial);
    expect(out).toBe(`${initial}${KEY}\n`);
  });

  test("arquivo inexistente: cria ~/.ssh, o arquivo, com a chave e modo 600", async () => {
    const out = await runWithHome(authorizedKeysLine(KEY), null);
    expect(out).toBe(`${KEY}\n`);
  });

  test("arquivo sem \\n final: quebra de linha antes da chave, nada colado", async () => {
    const out = await runWithHome(authorizedKeysLine(KEY), "ssh-ed25519 AAAA ultima-sem-quebra");
    expect(out).toBe(`ssh-ed25519 AAAA ultima-sem-quebra\n${KEY}\n`);
  });

  test("arquivo terminado em \\n sem a chave: acrescenta sem linha em branco", async () => {
    const out = await runWithHome(authorizedKeysLine(KEY), "ssh-ed25519 AAAA outra\n");
    expect(out).toBe(`ssh-ed25519 AAAA outra\n${KEY}\n`);
  });

  test("arquivo vazio: sem quebra extra", async () => {
    const out = await runWithHome(authorizedKeysLine(KEY), "");
    expect(out).toBe(`${KEY}\n`);
  });

  test("aspas simples na chave chegam byte a byte ao arquivo", async () => {
    const k = "ssh-ed25519 AAAA it's-mine";
    const out = await runWithHome(authorizedKeysLine(k), null);
    expect(out).toBe(`${k}\n`);
  });
});
