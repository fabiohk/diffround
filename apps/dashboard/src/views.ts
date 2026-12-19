export const uiViews = {
  now: {
    name: 'Agora',
    title: 'O que pede revisão',
    description: 'Comece pelo que voltou ou por um PR que ainda precisa do seu olhar.',
    icon: 'inbox',
  },
  watch: {
    name: 'Acompanhando',
    title: 'Em acompanhamento',
    description: 'Suas revisões em andamento e mudanças que estão com outra pessoa.',
    icon: 'watch',
  },
  archive: {
    name: 'Fora da fila',
    title: 'Fora da fila',
    description: 'Aprovações, itens ocultos e mudanças que não pedem ação sua.',
    icon: 'archive',
  },
} as const;
export const uiGroups = {
  now: [
    ['returning', 'Voltaram pra você'],
    ['mine', 'Seus PRs pedem você'],
    ['first', 'Ainda pra revisar'],
  ],
  watch: [
    ['owned', 'Você assumiu'],
    ['waiting', 'Na vez do autor'],
    ['authored', 'Seus PRs'],
    ['release', 'Releases abertas'],
    ['reviewing', 'Outras em revisão'],
  ],
  archive: [
    ['approved', 'Você aprovou'],
    ['hidden', 'Ocultos por você'],
    ['outside', 'Sem ação sua'],
  ],
} as const;
export const uiMarks = {
  search: '<circle cx="9.5" cy="9.5" r="4.5"/><path d="m13 13 4 4"/>',
  refresh: '<path d="M16.5 8a6 6 0 1 0 .1 4.2M17 4v4.8h-4.8"/>',
  filter: '<path d="M3.5 6h13M6 10h8m-5 4h2"/>',
  inbox: '<path d="M3 11 5 5h10l2 6v4.5h-14zm0 0h5l1 2h2l1-2h5"/>',
  watch: '<circle cx="10" cy="10" r="6.5"/><path d="M10 6v4l2.5 1.5"/>',
  archive: '<path d="M4.5 8v8h11V8M3.5 4.5h13v3.5h-13zM8 11h4"/>',
  box: '<path d="M3.5 6 10 3l6.5 3v8L10 17l-6.5-3zm0 0L10 9l6.5-3M10 9v8"/>',
  layers: '<path d="m3 7 7-4 7 4-7 4zm0 3 7 4 7-4m-14 3 7 4 7-4"/>',
  trophy:
    '<path d="M6 3h8v4a4 4 0 0 1-8 0zM6 5H3.5a2.5 2.5 0 0 0 2.7 3.4M14 5h2.5a2.5 2.5 0 0 1-2.7 3.4M10 11v3m-3 3h6m-5-3h4v3H8z"/>',
  close: '<path d="m5.5 5.5 9 9m0-9-9 9"/>',
  code: '<path d="m7.5 6-4 4 4 4m5-8 4 4-4 4"/>',
};
