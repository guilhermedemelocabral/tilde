// Arquivar com Desfazer. Arquivar encerra o processo da tarefa no motor (Service.Archive mata a janela do
// tmux), então o pedido só sai depois de uma janela de 5 s: Desfazer cancela e nada é encerrado. A página
// escondida ou fechada dentro da janela despeja o pedido na hora (o dono já decidiu). Durante a janela, e
// até a lista do motor confirmar, a linha some do menu (view.hideTasks). As regras puras estão em
// defer-queue.ts; a cola (guarda de duplicado, o erro que devolve a linha, o cancelamento) está em
// createArchive, que recebe o pedido e o aviso por parâmetro para o archive.test.ts trocá-los por falsos.
import { sessionAction, type Session, type WorkspaceView } from "./api";
import { createDeferredQueue, DEFAULT_DELAY_MS, stillHidden, type RunReason, type Timers } from "./defer-queue";
import { errorText } from "./dom";
import { clip } from "./risk";
import { showToast, type Toast, type ToastOpts } from "./toast";
import { sessionTitle } from "./view";

export interface ArchiveDeps {
  // O pedido de arquivar. keepalive: sai mesmo que a página esteja sendo fechada.
  request(wsId: string, sid: string, keepalive: boolean): Promise<unknown>;
  toast(text: string, opts?: ToastOpts): Toast;
  timers?: Timers;
  delayMs?: number;
}

// Onde o despejo escuta: a janela (pagehide) e o documento (página escondida).
export interface ArchiveEnv {
  win: { addEventListener(type: "pagehide", fn: () => void): void };
  doc: { readonly visibilityState: string; addEventListener(type: "visibilitychange", fn: () => void): void };
}

export interface Archive {
  wire(onChange: () => void, env: ArchiveEnv): void;
  flush(): number;
  hiddenTasks(): Set<string>;
  settleArchive(views: WorkspaceView[]): void;
  archiveTask(v: WorkspaceView, s: Session, a: { refresh(): void }, keyboard?: boolean): void;
  cancelArchive(wsId: string, sid: string): boolean;
}

export function createArchive(deps: ArchiveDeps): Archive {
  // Chave "wsId/sid" -> o aviso na tela, enquanto a janela está aberta.
  const toasts = new Map<string, Toast>();
  // Pedidos já enviados que a lista do motor ainda traz: a linha continua escondida (stillHidden).
  let sent: Map<string, number> = new Map();
  let changed: () => void = () => undefined;

  const queue = createDeferredQueue({ delayMs: deps.delayMs ?? DEFAULT_DELAY_MS, timers: deps.timers, onChange: () => changed() });

  return {
    // onChange: a tela repinta (a linha some ou volta). Liga também o despejo da fila quando a página sai:
    // pagehide (fechar, navegar) e visibilitychange para escondida (celular em segundo plano: a página pode
    // ser congelada e o temporizador não rodar).
    wire(onChange, env) {
      changed = onChange;
      const flush = (): void => {
        queue.flush();
      };
      env.win.addEventListener("pagehide", flush);
      env.doc.addEventListener("visibilitychange", () => {
        if (env.doc.visibilityState === "hidden") flush();
      });
    },

    flush: () => queue.flush(),

    // Tarefas que o menu esconde: as que esperam a janela e as já enviadas que a lista ainda traz.
    hiddenTasks: () => new Set([...queue.keys(), ...sent.keys()]),

    // A cada lista nova: solta o que a lista já não traz (o arquivar chegou) ou passou do teto.
    settleArchive(views) {
      if (sent.size === 0) return;
      sent = stillHidden(sent, views, Date.now());
    },

    // A tarefa vai para Arquivadas daqui a 5 s, salvo Desfazer. Já arquivando: não faz nada.
    // keyboard: o foco vai para o botão Desfazer (quem usa o teclado não tem outro caminho curto até ele).
    archiveTask(v, s, a, keyboard = false) {
      const wsId = v.workspace.id;
      const key = `${wsId}/${s.id}`;
      if (queue.has(key) || sent.has(key)) return;
      const label = clip(sessionTitle(v, s), 48);

      const send = async (why: RunReason): Promise<void> => {
        sent.set(key, Date.now());
        // O pedido sai antes de qualquer repintura: no despejo do pagehide nada pode vir antes dele.
        const req = deps.request(wsId, s.id, why === "flush");
        toasts.get(key)?.close();
        toasts.delete(key);
        changed();
        try {
          await req;
        } catch (e) {
          sent.delete(key);
          deps.toast(`Não arquivei ${label}: ${errorText(e)}`, { alert: true, ms: 8000 });
        }
        changed();
        a.refresh();
      };

      queue.schedule(key, send);
      toasts.set(
        key,
        deps.toast(`Arquivada: ${label} · ${v.workspace.alias}`, {
          action: {
            label: "Desfazer",
            run: () => {
              queue.cancel(key);
              toasts.delete(key);
            },
          },
          focusAction: keyboard,
        }),
      );
    },

    // O Encerrar… de uma tarefa com arquivamento pendente: o pedido de arquivar não pode sair depois do de
    // encerrar (a tarefa já não existiria e viria o alerta "Não arquivei"). true: havia um pendente, agora
    // cancelado, com o aviso fechado. Já enviado (ou sem pendente): false, e nada muda.
    cancelArchive(wsId, sid) {
      const key = `${wsId}/${sid}`;
      const was = queue.cancel(key);
      if (was) {
        toasts.get(key)?.close();
        toasts.delete(key);
      }
      return was;
    },
  };
}

const archive = createArchive({
  request: (wsId, sid, keepalive) => sessionAction(wsId, sid, "archive", keepalive ? { keepalive: true } : {}),
  toast: showToast,
});

export const archiveTask = archive.archiveTask;
export const cancelArchive = archive.cancelArchive;
export const hiddenTasks = archive.hiddenTasks;
export const settleArchive = archive.settleArchive;

export function wireArchive(onChange: () => void): void {
  archive.wire(onChange, { win: window, doc: document });
}
