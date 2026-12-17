export const uiViews={
  now:{name:'Agora',title:'O que pede revisão',description:'Comece pelo que voltou ou por um PR que ainda precisa do seu olhar.',icon:'inbox'},
  watch:{name:'Acompanhando',title:'Em acompanhamento',description:'Suas revisões em andamento e mudanças que estão com outra pessoa.',icon:'watch'},
  archive:{name:'Fora da fila',title:'Fora da fila',description:'Aprovações, itens ocultos e mudanças que não pedem ação sua.',icon:'archive'}
};
export const uiGroups={
  now:[['returning','Voltaram pra você'],['mine','Seus PRs pedem você'],['first','Ainda pra revisar']],
  watch:[['owned','Você assumiu'],['waiting','Na vez do autor'],['authored','Seus PRs'],['release','Releases abertas'],['reviewing','Outras em revisão']],
  archive:[['approved','Você aprovou'],['hidden','Ocultos por você'],['outside','Sem ação sua']]
};
