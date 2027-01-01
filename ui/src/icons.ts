// Ícones de estado das sessões (menu e abas). O markup é fixo: nenhum texto do usuário entra aqui.
export type SessionState = "working" | "waiting" | "shell" | "interrupted" | "offline";

export interface IconSpec {
  svg: string;
  label: string;
  className: string;
}

const OPEN = '<svg class="state-svg" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false">';

const SPECS: Record<SessionState, IconSpec> = {
  working: {
    label: "Trabalhando",
    className: "state-icon state-working pulse",
    svg: `${OPEN}<circle cx="6" cy="6" r="4" fill="currentColor"/></svg>`,
  },
  // Disco com um "!" vazado (fill-rule evenodd): a forma diz "esperando você" sem a cor e sem movimento.
  waiting: {
    label: "Esperando você",
    className: "state-icon state-waiting",
    svg: `${OPEN}<path fill="currentColor" fill-rule="evenodd" d="M6 1a5 5 0 1 1 0 10A5 5 0 1 1 6 1zM5.2 2.75h1.6v4H5.2zM6 7.65a.95.95 0 1 0 0 1.9a.95.95 0 1 0 0-1.9z"/></svg>`,
  },
  shell: {
    label: "No shell",
    className: "state-icon state-shell",
    svg: `${OPEN}<circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`,
  },
  interrupted: {
    label: "Interrompida",
    className: "state-icon state-interrupted",
    svg: `${OPEN}<path d="M9.7 6A3.7 3.7 0 1 1 8.6 3.4L9.7 4.5" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/><path d="M9.7 2.2v2.3H7.4" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  },
  offline: {
    label: "Sem conexão",
    className: "state-icon state-offline",
    svg: `${OPEN}<circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-dasharray="2 1.5"/><line x1="2" y1="10" x2="10" y2="2" stroke="currentColor" stroke-width="1.2"/></svg>`,
  },
};

export function iconFor(s: SessionState): IconSpec {
  return { ...(SPECS[s] ?? SPECS.offline) };
}

// Elemento do ícone com role="img" e aria-label = rótulo do estado.
export function stateIcon(s: SessionState): HTMLSpanElement {
  const { svg, label, className } = iconFor(s);
  const el = document.createElement("span");
  el.className = className;
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", label);
  el.innerHTML = svg;
  return el;
}

// Ícones de traço do menu (cabeçalho, rodapé e ações das linhas): 24×24, traço de 1,75, cor do texto.
// Markup fixo, sem texto do usuário.
const STROKE = (body: string, size = 16): string =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

export const ICON_SEARCH = STROKE('<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>');
export const ICON_MENU = STROKE('<path d="M4 7h16M4 12h16M4 17h16"/>');
export const ICON_CLOSE = STROKE('<path d="M6 6l12 12M18 6 6 18"/>');
export const ICON_EXPAND = STROKE('<path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/>', 14);
export const ICON_FILTER = STROKE('<path d="M4 6.5h16M7 12h10M10 17.5h4"/>');
export const ICON_GROUP = STROKE('<rect x="3.5" y="4.5" width="17" height="6" rx="1.5"/><rect x="3.5" y="13.5" width="17" height="6" rx="1.5"/>');
export const ICON_PLUS = STROKE('<path d="M12 5v14M5 12h14"/>');
export const ICON_FOLDER_PLUS = STROKE(
  '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10.5v5M9.5 13h5"/>',
);
export const ICON_RECONNECT = STROKE('<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/>');
export const ICON_CHEVRON = STROKE('<path d="m7 10 5 5 5-5"/>', 14);
export const ICON_CHECK = STROKE('<path d="m5 12.5 4.5 4.5L19 7.5"/>', 14);
// Clipe: enviar imagem (barra de teclas).
export const ICON_CLIP = STROKE(
  '<path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l8.6-8.6a4 4 0 0 1 5.7 5.7l-8.6 8.6a2 2 0 0 1-2.8-2.8l8.5-8.5"/>',
  18,
);
export const ICON_GEAR = STROKE(
  '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
);
export const ICON_HELP = STROKE(
  '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.2a2.5 2.5 0 0 1 4.9.8c0 1.6-2.4 2.1-2.4 3.5"/><circle cx="12" cy="16.8" r="0.6" fill="currentColor" stroke="none"/>',
);
export const ICON_MORE =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>';
// Alça de arrastar: 2×3 pontos.
export const ICON_GRIP =
  '<svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor" aria-hidden="true" focusable="false"><circle cx="3" cy="3" r="1.3"/><circle cx="7" cy="3" r="1.3"/><circle cx="3" cy="8" r="1.3"/><circle cx="7" cy="8" r="1.3"/><circle cx="3" cy="13" r="1.3"/><circle cx="7" cy="13" r="1.3"/></svg>';
// Tarefa no Mural: um quadradinho 2×2.
export const ICON_WALL =
  '<svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true" focusable="false"><rect x="0.5" y="0.5" width="3.8" height="3.8" rx="0.7"/><rect x="5.7" y="0.5" width="3.8" height="3.8" rx="0.7"/><rect x="0.5" y="5.7" width="3.8" height="3.8" rx="0.7"/><rect x="5.7" y="5.7" width="3.8" height="3.8" rx="0.7"/></svg>';

// Span com um dos ícones acima (markup fixo).
export function glyph(markup: string, cls: string): HTMLSpanElement {
  const el = document.createElement("span");
  el.className = cls;
  el.innerHTML = markup;
  return el;
}
