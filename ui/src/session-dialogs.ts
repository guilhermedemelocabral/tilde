// Os ⋯ da tarefa, do projeto e da máquina, a tarefa interrompida, Renomear e Editar projeto, e a tarefa nova num
// projeto (newTerminal). Todos montados sobre a lista de escolhas e a pergunta de choices.ts (openChoices,
// confirmDialog), que é de onde as outras telas também os pegam.
import { createSession, deleteWorkspace, moveAlias, moveSession, sessionAction, setSessionTitle, updateWorkspace, type Launcher, type Machine, type Session, type Workspace, type WorkspaceView } from "./api";
import { archiveTask, cancelArchive } from "./archive";
import { confirmDialog, openChoices } from "./choices";
import { errorText, field, h } from "./dom";
import { harnessLaunchers } from "./harness";
import { openDialog } from "./layout";
import { clip, endConfirmText } from "./risk";
import { showToast } from "./toast";
import { sessionTitle } from "./view";
import type { Tab } from "./state";
import type { WallPort } from "./wall";
import { putChoices } from "./wall-slots";

// Ações que os diálogos pedem à tela principal.
export interface Actions {
  // Abre (ou foca) a aba. fromSidebar: no celular, o menu lateral fecha depois.
  openSession(t: Tab, fromSidebar: boolean): void;
  // Recarrega a lista depois de uma mudança.
  refresh(): void;
  activateTab(i: number): void;
  closeTab(i: number): void;
  moveTab?(from: number, to: number): void;
  // Abre o navegador de pastas já na máquina alias (o + da máquina).
  pickFolder(alias: string): void;
  // Move a pasta delta posições entre as pastas do menu da mesma máquina.
  moveFolder(id: string, delta: number): Promise<void>;
  // Comando de retomada do lançador que abriu a tarefa ("" sem lançador ou sem retomada).
  resumeFor(s: Session): string;
  // Lançadores configurados em ⚙ › Lançador.
  launchers(): Launcher[];
  // O Mural desta tela, ou null quando ele não existe (celular ou Fold fechado, ainda carregando).
  wall(): WallPort | null;
  // Confiar na chave de uma máquina nova: abre o diálogo com a impressão digital (dialogs.ts).
  trustMachine(alias: string): void;
  // Reconectar uma máquina: derruba o pool SSH no motor, refaz os sockets abertos nela e recarrega.
  reconnectMachine(alias: string): void;
  // Reconexão em andamento para esta máquina: desabilita o botão para não duplicar pedidos.
  isReconnecting?(alias: string): boolean;
}

// Abre uma tarefa numa pasta (launcher "": shell, ou o nome de um lançador), abre a aba (salvo se pedida
// para um quadro específico do Mural) e recarrega a lista.
export async function newTerminal(ws: Workspace, a: Actions, fromSidebar: boolean, launcher = "", wallTile?: number): Promise<void> {
  const s: Session = await createSession(ws.id, { launcher, cols: 120, rows: 40 });
  const tab: Tab = { wsId: ws.id, sid: s.id };
  const wall = a.wall();
  if (wallTile !== undefined && wall !== null) {
    wall.placeNew(tab, wallTile);
  } else {
    wall?.placeNew(tab);
    a.openSession(tab, fromSidebar);
  }
  a.refresh();
}

// Menu curto de 1 passo ao clicar no nome de uma pasta vazia (ou "Nova tarefa…" no ⋯): escolhe entre
// Terminal (shell) e os lançadores configurados, evitando criar sessão SSH em segundo plano por acidente.
export function openStartTaskMenu(ws: Workspace, a: Actions, fromSidebar: boolean): HTMLDialogElement {
  return openChoices(
    `Nova tarefa em ${ws.label}`,
    () => [
      { label: "Terminal (shell)", sub: ws.alias, run: () => newTerminal(ws, a, fromSidebar, "") },
      ...harnessLaunchers(a.launchers()).map((l) => ({
        label: l.name,
        sub: l.cmd,
        run: () => newTerminal(ws, a, fromSidebar, l.name),
      })),
    ],
    { closeLabel: "Cancelar" },
  );
}

// Menu ⋯ da máquina: adicionar projeto nela (abre o navegador de pastas já nela) e subir e descer na
// lista de máquinas. A posição vem de alias; fora da lista (-1) ela só existe pelas pastas e não se move.
export function openMachineMenu(machines: Machine[], alias: string, a: Actions): HTMLDialogElement {
  const i = machines.findIndex((m) => m.alias === alias);
  const after = (fn: () => Promise<void>) => async () => {
    await fn();
    a.refresh();
  };
  return openChoices(alias, () => [
    ...(i >= 0
      ? [
          {
            label: a.isReconnecting?.(alias) ? "Reconectando…" : "Reconectar",
            disabled: a.isReconnecting?.(alias) === true,
            run: () => {
              a.reconnectMachine(alias);
            },
          },
        ]
      : []),
    {
      label: "Adicionar projeto…",
      run: () => {
        a.pickFolder(alias);
      },
    },
    { label: "Subir", disabled: i <= 0, run: after(() => moveAlias(alias, -1)) },
    { label: "Descer", disabled: i < 0 || i === machines.length - 1, run: after(() => moveAlias(alias, 1)) },
  ]);
}

// Menu ⋯ do workspace (pasta): nova tarefa, subir, descer, editar, remover. folders são as pastas da
// mesma máquina (a ordem é por máquina); j é a posição da pasta nelas.
export function openWorkspaceMenu(folders: WorkspaceView[], j: number, a: Actions): HTMLDialogElement {
  const ws = folders[j].workspace;
  const after = (fn: () => Promise<void>) => async () => {
    await fn();
    a.refresh();
  };
  return openChoices(ws.label, () => [
    // O mesmo que clicar na linha do projeto (escolhe lançador se houver configurados), alcançável pelo teclado.
    {
      label: harnessLaunchers(a.launchers()).length > 0 ? "Nova tarefa…" : "Nova tarefa",
      run: () => {
        if (harnessLaunchers(a.launchers()).length > 0) openStartTaskMenu(ws, a, true);
        else return newTerminal(ws, a, true);
      },
    },
    { label: "Subir", disabled: j === 0, run: after(() => a.moveFolder(ws.id, -1)) },
    { label: "Descer", disabled: j === folders.length - 1, run: after(() => a.moveFolder(ws.id, 1)) },
    {
      label: "Editar",
      run: () => {
        openEditWorkspace(ws, a);
      },
    },
    {
      label: "Remover",
      danger: true,
      run: async () => {
        const ok = await confirmDialog(
          `Remover ${clip(ws.label, 40)} do menu?`,
          "O projeto some do menu em todos os aparelhos. As tarefas continuam na máquina.",
          { danger: true, ok: "Remover projeto" },
        );
        if (!ok) return;
        await deleteWorkspace(ws.id);
        a.refresh();
      },
    },
  ]);
}

// Menu ⋯ da tarefa (da linha do menu, da aba e do quadro): subir, descer, renomear, o Mural, arquivar e,
// no fim e à parte, encerrar.
export function openSessionMenu(v: WorkspaceView, j: number, s: Session, a: Actions): HTMLDialogElement {
  const wsId = v.workspace.id;
  const tab: Tab = { wsId, sid: s.id };
  const wall = a.wall();
  const after = (fn: () => Promise<void>) => async () => {
    await fn();
    a.refresh();
  };
  return openChoices(sessionTitle(v, s), () => [
    {
      label: "Novo terminal nesta pasta",
      run: () => newTerminal(v.workspace, a, false, ""),
    },
    { label: "Subir", disabled: j === 0, run: after(() => moveSession(wsId, s.id, -1)) },
    { label: "Descer", disabled: j === v.sessions.length - 1, run: after(() => moveSession(wsId, s.id, 1)) },
    {
      label: "Renomear…",
      run: () => {
        openRenameSession(v, s, a);
      },
    },
    ...(wall === null
      ? []
      : [
          wall.has(tab)
            ? {
                label: "Tirar do Mural",
                run: () => {
                  wall.take(tab);
                  showToast(`Fora do Mural: ${clip(sessionTitle(v, s), 40)}`, { ms: 3000 });
                },
              }
            : {
                label: "Pôr no Mural…",
                run: () => {
                  openPutOnWall(v, s, wall);
                },
              },
        ]),
    {
      label: "Arquivar",
      // Pelo teclado, o Desfazer recebe o foco (não há outro caminho curto até ele).
      run: ({ keyboard }) => archiveTask(v, s, a, keyboard),
    },
    {
      label: "Encerrar…",
      danger: true,
      separated: true,
      run: () => {
        void endTask(v, s, a);
      },
    },
  ]);
}

// Encerrar a tarefa, com a confirmação do app: título, projeto, máquina e, se o lançador tem, como retomar.
async function endTask(v: WorkspaceView, s: Session, a: Actions): Promise<void> {
  const name = clip(sessionTitle(v, s), 60);
  const ok = await confirmDialog(`Encerrar “${name}”?`, endConfirmText(v.workspace.alias, v.workspace.label, a.resumeFor(s)), {
    danger: true,
    ok: "Encerrar tarefa",
  });
  if (!ok) return;
  // Arquivamento pendente (a janela do Desfazer): cancela, senão o pedido sairia depois do encerrar e viria o
  // alerta "Não arquivei" de uma tarefa que o dono mandou encerrar.
  cancelArchive(v.workspace.id, s.id);
  try {
    await sessionAction(v.workspace.id, s.id, "end");
  } catch (e) {
    showToast(`Não encerrei ${clip(name, 40)}: ${errorText(e)}`, { alert: true, ms: 8000 });
  }
  a.refresh();
}

// "Pôr no Mural…": o quadro numa lista de botões (o mesmo que arrastar, sem arrastar). Em cima, o primeiro
// livre; depois cada quadro desta tela, dizendo se está vazio ou quem sai dele. No Ajustar as tarefas ficam
// em sequência, então só há o fim da fila e os quadros ocupados (trocar um por esta).
function openPutOnWall(v: WorkspaceView, s: Session, wall: WallPort): HTMLDialogElement {
  const tab: Tab = { wsId: v.workspace.id, sid: s.id };
  const put = (tile: number) => () => {
    wall.put(tab, tile);
    showToast(`No Mural, quadro ${tile + 1}: ${clip(sessionTitle(v, s), 40)}`, { ms: 3000 });
  };
  const dialog = openChoices(
    "Pôr no Mural",
    () => putChoices(wall.frames()).map((c) => ({ label: c.label, sub: c.sub, run: put(c.tile) })),
    { hint: sessionTitle(v, s), empty: "O Mural não tem quadro nesta tela." },
  );
  return dialog;
}

// Renomear a tarefa: o campo começa com o título atual. Salvar vazio (ou "Voltar ao automático") volta ao título do agente.
export function openRenameSession(v: WorkspaceView, s: Session, a: Actions): HTMLDialogElement {
  const wsId = v.workspace.id;
  const input = h("input", {
    attrs: { type: "text", value: s.title, maxlength: "80", autocomplete: "off", "aria-label": "Nome da tarefa" },
  });
  const err = h("p", { cls: "msg danger line", attrs: { role: "alert" } });
  const saveBtn = h("button", { cls: "btn primary", text: "Salvar", attrs: { type: "submit" } });
  const cancelBtn = h("button", { cls: "btn", text: "Cancelar", attrs: { type: "button" } });
  const autoBtn = h("button", { cls: "btn", text: "Voltar ao automático", attrs: { type: "button" } });
  const actions = s.titleManual ? [autoBtn, cancelBtn, saveBtn] : [cancelBtn, saveBtn];
  const form = h("form", { cls: "cfg-form" }, field("Nome", input, err), h("div", { cls: "row-actions" }, ...actions));
  const dialog = openDialog(h("div", { cls: "cfg" }, h("h2", { text: "Renomear tarefa" }), form));
  cancelBtn.addEventListener("click", () => dialog.close());

  // Grava o título (texto vazio volta ao automático) e fecha. Erro do motor fica no diálogo.
  const save = async (title: string): Promise<void> => {
    err.textContent = "";
    saveBtn.disabled = true;
    autoBtn.disabled = true;
    try {
      await setSessionTitle(wsId, s.id, title);
      dialog.close();
      a.refresh();
    } catch (e) {
      err.textContent = errorText(e);
      saveBtn.disabled = false;
      autoBtn.disabled = false;
    }
  };
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void save(input.value.trim());
  });
  autoBtn.addEventListener("click", () => void save(""));
  return dialog;
}

// Toque numa tarefa interrompida: oferece Reabrir ou Arquivar. Nunca tenta anexar. O foco começa em
// Cancelar: um Enter solto não reabre (reabrir digita o comando de retomada na máquina). Arquivar segue o
// mesmo caminho adiado do menu ⋯ (aviso e Desfazer por 5 s).
export function openInterruptedDialog(v: WorkspaceView, s: Session, a: Actions): HTMLDialogElement {
  const wsId = v.workspace.id;
  return openChoices(
    "Tarefa interrompida",
    () => [
      {
        label: "Reabrir",
        run: async () => {
          await sessionAction(wsId, s.id, "reopen");
          a.openSession({ wsId, sid: s.id }, true);
          a.refresh();
        },
      },
      {
        label: "Arquivar",
        run: ({ keyboard }) => archiveTask(v, s, a, keyboard),
      },
    ],
    { hint: `${v.workspace.label} · ${s.label}`, closeLabel: "Cancelar", focus: "close" },
  );
}

// Editar workspace: Nome e Pasta. O erro do motor aparece sob o formulário.
export function openEditWorkspace(ws: Workspace, a: Actions): HTMLDialogElement {
  const nameInput = h("input", { attrs: { type: "text", value: ws.label, autocomplete: "off", "aria-label": "Nome" } });
  const dirInput = h("input", {
    attrs: { type: "text", value: ws.dir, autocomplete: "off", spellcheck: "false", autocapitalize: "off", "aria-label": "Pasta" },
  });
  const err = h("p", { cls: "msg danger line", attrs: { role: "alert" } });
  const saveBtn = h("button", { cls: "btn primary", text: "Salvar", attrs: { type: "submit" } });
  const cancelBtn = h("button", { cls: "btn", text: "Cancelar", attrs: { type: "button" } });
  const form = h(
    "form",
    { cls: "cfg-form" },
    field("Nome", nameInput),
    field("Pasta", dirInput, err),
    h("div", { cls: "row-actions" }, cancelBtn, saveBtn),
  );
  const dialog = openDialog(h("div", { cls: "cfg" }, h("h2", { text: `Editar ${ws.label}` }), form));
  dialog.classList.add("wide");
  cancelBtn.addEventListener("click", () => dialog.close());

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    err.textContent = "";
    saveBtn.disabled = true;
    try {
      await updateWorkspace(ws.id, { label: nameInput.value.trim(), dir: dirInput.value.trim() });
      dialog.close();
      a.refresh();
    } catch (e2) {
      err.textContent = errorText(e2);
      saveBtn.disabled = false;
    }
  });
  return dialog;
}
