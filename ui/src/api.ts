// Cliente tipado da API REST do motor. Um tipo por JSON e uma função por rota.
// O token vem de localStorage["pier.token"]; um 401 limpa o token e avisa a tela.

export type ErrorCode = "unauthorized" | "rate_limited" | "not_found" | "invalid" | "conflict" | "internal" | "forbidden" | "too_large" | "unavailable";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export type SessionState = "working" | "waiting" | "shell" | "interrupted" | "offline" | "";

export interface Alias {
  name: string;
  user: string;
  host: string;
  port: number;
  order: number;
}

export interface Workspace {
  id: string;
  label: string;
  alias: string;
  dir: string;
  order: number;
}

// Listagem de uma pasta remota: caminho absoluto, pai ("" na raiz), subpastas e corte.
export interface DirListing {
  path: string;
  parent: string;
  dirs: string[];
  truncated: boolean;
}

export interface Launcher {
  name: string;
  cmd: string;
  resume: string;
}

export interface Session {
  id: string;
  workspaceId: string;
  label: string;
  cmd: string;
  order: number;
  archived: boolean;
  state: SessionState;
  cols: number; // largura real da janela tmux; 0 sem painel
  rows: number;
  created: string;
  title: string; // título que o agente põe no terminal; "" = sem título (usa o rótulo)
  titleManual: boolean; // true = nome dado à mão, o título automático não o troca
  activity: string; // RFC 3339; "" sem medida: última vez que a tela da tarefa mudou
}

// --- mural ---

export interface WallRect {
  r: number;
  c: number;
  h: number;
  w: number;
}

export interface WallLayout {
  id: string;
  name: string;
  cols: number;
  rows: number;
  merges: WallRect[];
  // Automático: a tela calcula as colunas (cols e merges são o desenho até a tela medir).
  auto?: boolean;
}

// Mesma forma de Tab (state.ts): a sessão de um workspace ocupando um quadro.
export interface WallSlot {
  wsId: string;
  sid: string;
}

export interface Wall {
  layoutId: string;
  slots: (WallSlot | null)[];
}

export interface WallDoc {
  presets: WallLayout[];
  layouts: WallLayout[];
  wall: Wall;
}

export interface WorkspaceView {
  workspace: Workspace;
  sessions: Session[];
  archived: Session[];
  error: string;
}

export interface ExternalTmux {
  name: string;
  activity: string;
  windows: number;
  command: string;
  path: string;
}

export interface SSHConfigHost {
  name: string;
  user: string;
  host: string;
  port: number;
  exists: boolean;
}

// Uma máquina (alias) com o erro da última tentativa de falar com ela ("" = ok).
export interface Machine {
  alias: string;
  error: string;
  external?: ExternalTmux[];
}

// Resposta de GET /api/sessions: as máquinas (inclusive as sem pasta) e as pastas com suas sessões.
export interface Listing {
  machines: Machine[];
  workspaces: WorkspaceView[];
}

export interface HostKey {
  hostPort: string;
  key: string;
  fingerprint: string;
}

export type TestResult = "ok" | "refused" | "auth" | "timeout" | "hostkey-unknown" | "hostkey-mismatch" | "error";

export interface AliasTest {
  result: TestResult;
  detail: string;
  fingerprint: string;
  key: string;
  user: string;
  host: string;
  port: number;
  hostPort: string;
}

export interface ReconnectResult {
  result: TestResult;
  detail: string;
}

// Alvo de um alias: ou uma URI ssh://, ou campos separados.
export type AliasSpec = { uri: string } | { user: string; host: string; port: number };

export interface ExportDoc {
  aliases: Alias[];
  workspaces: Workspace[];
  launchers: Launcher[];
}

export type SessionAction = "archive" | "reopen" | "end";

const TOKEN_KEY = "pier.token";

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

// Cópia em memória: vale quando o armazenamento do navegador está bloqueado ou falha.
let memToken: string | null = null;

export function getToken(): string | null {
  if (memToken !== null) return memToken;
  try {
    return storage()?.getItem(TOKEN_KEY) ?? null;
  } catch {
    return null;
  }
}

export function setToken(token: string): void {
  memToken = token;
  try {
    storage()?.setItem(TOKEN_KEY, token);
  } catch {
    // Sem armazenamento: o token vale só nesta página (memToken).
  }
}

export function clearToken(): void {
  memToken = null;
  try {
    storage()?.removeItem(TOKEN_KEY);
  } catch {
    // Nada a limpar se o armazenamento não existe.
  }
}

let onUnauthorized: (() => void) | null = null;

// A tela registra o aviso que mostra o pedido de token quando um 401 chega.
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn;
}

// auth: false = sem cabeçalho; string = token explícito (validação: um 401 não mexe no
// token guardado); ausente = token guardado (um 401 limpa o token e avisa a tela).
// timeoutMs sobrepõe o prazo padrão da chamada (READ_TIMEOUT_MS ou WRITE_TIMEOUT_MS).
interface CallOpts {
  auth?: false | string;
  timeoutMs?: number;
  // O pedido sobrevive à página (fetch keepalive): para o que precisa sair quando ela está indo embora.
  keepalive?: boolean;
}

// Tempo máximo de uma chamada, do envio até o corpo lido. Passado disso a tela desiste (erro de
// rede): uma requisição presa não pode ocupar o sondador para sempre. Leitura (GET) e polling: 8 s.
// Mutação (POST, PUT, DELETE, inclusive o teste de alias): 20 s, acima dos prazos do motor (15 s
// para sessões e pastas; 10 s para o teste de alias e a discagem), para não cortar antes dele.
export const READ_TIMEOUT_MS = 8000;
export const WRITE_TIMEOUT_MS = 20000;
// Imagem: até 10 MB subindo pela rede do celular, e o motor espera até 60 s pela máquina.
export const IMAGE_TIMEOUT_MS = 90000;

async function call<T>(method: string, path: string, body?: unknown, opts: CallOpts = {}): Promise<T> {
  const headers: Record<string, string> = {};
  // Blob vai cru, com o tipo dele (imagem); o resto vai como JSON.
  if (body instanceof Blob) headers["Content-Type"] = body.type || "application/octet-stream";
  else if (body !== undefined) headers["Content-Type"] = "application/json";
  const token = opts.auth === false ? null : typeof opts.auth === "string" ? opts.auth : getToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const ctl = new AbortController();
  const timeout = opts.timeoutMs ?? (method === "GET" ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS);
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    return await exchange<T>(method, path, headers, body, opts, token, ctl.signal);
  } catch (e) {
    if (ctl.signal.aborted) throw new ApiError(0, "network", "sem conexão com o motor");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function exchange<T>(
  method: string,
  path: string,
  headers: Record<string, string>,
  body: unknown,
  opts: CallOpts,
  token: string | null,
  signal: AbortSignal,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
      signal,
      ...(opts.keepalive ? { keepalive: true } : {}),
    });
  } catch {
    throw new ApiError(0, "network", "sem conexão com o motor");
  }

  if (!res.ok) {
    let code = "internal";
    let message = res.statusText || `HTTP ${res.status}`;
    try {
      const j = (await res.json()) as { error?: { code?: string; message?: string } };
      if (j.error?.code) code = j.error.code;
      if (j.error?.message) message = j.error.message;
    } catch {
      // Corpo que não é JSON: fica o status.
    }
    // Só age se o token desta requisição ainda é o guardado: um 401 tardio de um token
    // antigo não pode apagar um token novo já validado.
    if (res.status === 401 && opts.auth === undefined && getToken() === token) {
      clearToken();
      onUnauthorized?.();
    }
    throw new ApiError(res.status, code, message);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const seg = (s: string) => encodeURIComponent(s);

// --- aliases ---

export async function listAliases(): Promise<Alias[]> {
  return (await call<{ aliases: Alias[] }>("GET", "/api/aliases")).aliases;
}

export async function listSSHConfig(): Promise<SSHConfigHost[]> {
  const r = await call<{ hosts?: SSHConfigHost[] }>("GET", "/api/ssh-config");
  return r.hosts ?? [];
}

export function createAlias(name: string, spec: AliasSpec): Promise<Alias> {
  return call("POST", "/api/aliases", { name, ...spec });
}

export function deleteAlias(name: string): Promise<void> {
  return call("DELETE", `/api/aliases/${seg(name)}`);
}

// Sobe (-1) ou desce (1) a máquina na lista.
export function moveAlias(name: string, delta: number): Promise<void> {
  return call("POST", `/api/aliases/${seg(name)}/move`, { delta });
}

// Derruba a conexão de controle guardada no motor e sonda a máquina já com uma conexão nova.
export function reconnectAlias(name: string): Promise<ReconnectResult> {
  return call("POST", `/api/aliases/${seg(name)}/reconnect`);
}

export function testAlias(spec: AliasSpec): Promise<AliasTest> {
  return call("POST", "/api/aliases/test", spec);
}

// Subpastas de um caminho no host do alias. Tem prazo de 20 s: a primeira listagem pode discar
// o SSH, e 8 s cortaria antes do motor.
export function listDirs(alias: string, path: string): Promise<DirListing> {
  return call("GET", `/api/aliases/${seg(alias)}/dirs?path=${encodeURIComponent(path)}`, undefined, {
    timeoutMs: WRITE_TIMEOUT_MS,
  });
}

// Chave pública do motor (linha authorized_keys). Sem chave própria o motor responde 404, que é a resposta
// normal do motor da web: devolve null e a tela não mostra a seção. A resposta (chave ou null) vale para a
// página inteira: as Configurações perguntam uma vez, não a cada abertura do ⚙. Erro não fica guardado (a
// próxima chamada tenta de novo). Chamadas simultâneas dividem o mesmo pedido.
let pubKey: Promise<string | null> | null = null;

export function getPublicKey(): Promise<string | null> {
  if (pubKey === null) {
    const asking = (async (): Promise<string | null> => {
      try {
        return (await call<{ publicKey: string }>("GET", "/api/pubkey")).publicKey;
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    })();
    pubKey = asking;
    asking.catch(() => {
      if (pubKey === asking) pubKey = null;
    });
  }
  return pubKey;
}

// --- chaves de host ---

export async function listHostKeys(): Promise<HostKey[]> {
  return (await call<{ hostKeys: HostKey[] }>("GET", "/api/hostkeys")).hostKeys;
}

export function putHostKey(hostPort: string, key: string): Promise<void> {
  return call("POST", "/api/hostkeys", { hostPort, key });
}

export function deleteHostKey(hostPort: string): Promise<void> {
  return call("DELETE", `/api/hostkeys/${seg(hostPort)}`);
}

// --- workspaces ---

export function createWorkspace(input: { alias: string; dir: string; label?: string }): Promise<Workspace> {
  return call("POST", "/api/workspaces", input);
}

export function updateWorkspace(id: string, input: { label?: string; dir?: string }): Promise<Workspace> {
  return call("PUT", `/api/workspaces/${seg(id)}`, input);
}

export function deleteWorkspace(id: string): Promise<void> {
  return call("DELETE", `/api/workspaces/${seg(id)}`);
}

export function moveWorkspace(id: string, delta: number): Promise<void> {
  return call("POST", `/api/workspaces/${seg(id)}/move`, { delta });
}

// --- lançadores ---

export async function listLaunchers(): Promise<Launcher[]> {
  return (await call<{ launchers: Launcher[] }>("GET", "/api/launchers")).launchers;
}

export async function putLaunchers(launchers: Launcher[]): Promise<Launcher[]> {
  return (await call<{ launchers: Launcher[] }>("PUT", "/api/launchers", { launchers })).launchers;
}

// --- exportar e importar ---

export function exportAll(): Promise<ExportDoc> {
  return call("GET", "/api/export");
}

export function importAll(doc: ExportDoc): Promise<void> {
  return call("POST", "/api/import", doc);
}

// --- sessões ---

// Com token, valida esse token sem guardá-lo. Sem token, usa o guardado.
export function listSessions(token?: string): Promise<Listing> {
  const opts: CallOpts = token === undefined ? {} : { auth: token };
  return call<Listing>("GET", "/api/sessions", undefined, opts);
}

// launcher "" = shell puro.
export function createSession(wsId: string, input: { launcher: string; cols: number; rows: number }): Promise<Session> {
  return call("POST", `/api/workspaces/${seg(wsId)}/sessions`, input);
}

// Grava o harness (lançador) de uma sessão existente.
export function setSessionHarness(wsId: string, sid: string, launcher: string): Promise<void> {
  return call("POST", `/api/workspaces/${seg(wsId)}/sessions/${seg(sid)}/harness`, { launcher });
}

// keepalive: o pedido sai mesmo que a página esteja sendo fechada (o arquivar adiado despeja no pagehide).
export function sessionAction(wsId: string, sid: string, action: SessionAction, opts: { keepalive?: boolean } = {}): Promise<void> {
  return call("POST", `/api/workspaces/${seg(wsId)}/sessions/${seg(sid)}/${action}`, undefined, opts.keepalive ? { keepalive: true } : {});
}

export function moveSession(wsId: string, sid: string, delta: number): Promise<void> {
  return call("POST", `/api/workspaces/${seg(wsId)}/sessions/${seg(sid)}/move`, { delta });
}

// Título dado à mão; "" volta ao automático.
export function setSessionTitle(wsId: string, sid: string, title: string): Promise<void> {
  return call("POST", `/api/workspaces/${seg(wsId)}/sessions/${seg(sid)}/title`, { title });
}

// Grava a imagem na máquina da pasta (~/.cache/tilde/imagens) e devolve o caminho absoluto lá.
export async function uploadImage(wsId: string, image: Blob): Promise<string> {
  const r = await call<{ path: string }>("POST", `/api/workspaces/${seg(wsId)}/images`, image, { timeoutMs: IMAGE_TIMEOUT_MS });
  return r.path;
}

// Anexo WebSocket: URL sem a query (cols/rows), sem abrir a conexão aqui.
export function attachUrl(wsId: string, sid: string): string {
  const proto = globalThis.location?.protocol === "https:" ? "wss:" : "ws:";
  const host = globalThis.location?.host ?? "127.0.0.1:7681";
  if (wsId.startsWith("ext:")) {
    return `${proto}//${host}/api/aliases/${seg(wsId.slice(4))}/tmux/${seg(sid)}/attach`;
  }
  return `${proto}//${host}/api/workspaces/${seg(wsId)}/sessions/${seg(sid)}/attach`;
}

// Subprotocolos do anexo: ["pier", token]. Sem token devolve null: não se abre o socket
// (um subprotocolo vazio lança exceção no navegador); o diálogo de token cuida disso.
export function attachProtocols(): string[] | null {
  const token = getToken();
  return token ? ["pier", token] : null;
}

// --- mural ---

export function getWall(): Promise<WallDoc> {
  return call("GET", "/api/wall");
}

// Grava o mural e devolve o que o motor gravou.
export async function putWall(w: Wall): Promise<Wall> {
  return (await call<{ wall: Wall }>("PUT", "/api/wall", w)).wall;
}

export function createWallLayout(input: { name: string; cols: number; rows: number; merges: WallRect[] }): Promise<WallLayout> {
  return call("POST", "/api/wall/layouts", input);
}

export function deleteWallLayout(id: string): Promise<void> {
  return call("DELETE", `/api/wall/layouts/${seg(id)}`);
}

// Query do anexo de um quadro: ignoreSize=1 faz o tmux anexar com -f ignore-size, para o quadro
// não mudar o tamanho da sessão nos outros clientes.
export function attachQuery(cols: number, rows: number, ignoreSize: boolean): string {
  const q = `?cols=${cols}&rows=${rows}`;
  return ignoreSize ? `${q}&ignoreSize=1` : q;
}
