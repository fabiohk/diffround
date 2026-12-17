import demo from '../../../crates/cli/demo.json';
import {engine} from './engine';
export type Action = 'take' | 'return' | 'hide' | 'restore';
export interface Row {
  key:string; repo:string; number:number; title:string; reason:string;
  instance:string; stack:string; author:string; authorLabel?:string;
  identity:{provider:string}; section:string; group:string;
  size?:{files:number; additions:number; deletions:number};
  age?:number; churn?:number; ci:string; webUrl?:string;
  hidden:boolean; taken:boolean; pending:boolean; yours:boolean;
  releaseChecklist?:{covered:unknown[];warnings:string[];total:number};
  lane:string; head:string; viewer:string; step?:{text:string};
}
export interface Payload {
  rows:Row[]; mode:string; prompts?:Prompts; trophies?:{trophies:Trophy[]};
}
export const native = !!document.querySelector('meta[name="diffround-local"]');
export async function request<T=Payload>(path:string, body?:unknown):Promise<T> {
  const response = await fetch('/api/'+path, {
    method:body === undefined ? 'GET':'POST',
    headers:{'X-DiffRound-Request':'1','Content-Type':'application/json'},
    body:JSON.stringify(body), cache:'no-store'
  });
  if(!response.ok) throw new Error('Não foi possível atualizar a fila.');
  return response.json();
}
type Marks = Record<string,{taken?:boolean; hidden?:boolean}>;
export function demoSource(round:boolean){
  const raw=structuredClone(demo);
  if(round){
    raw.asOf='2026-12-08T16:00:00Z';
    raw.prs=raw.prs.map(p=>p.identity.project==='atlas/infra'&&p.number===16
      ? {...p,head:'b',linearCommits:['a','b'],ci:'passed'}:p);
  }
  return raw;
}

export function demoState():{round:boolean;marks:Marks}{
  try{
    const state=JSON.parse(preference('inbox-v2','{}'));
    if(state?.v===3 && typeof state.local==='object' && state.local)
      return {round:state.round===1,marks:state.local};
  }catch { /* Start fresh if saved data is unreadable. */ }
  return {round:false,marks:{}};
}
export function offlineRows(snapshot:unknown,marks:Marks,history:unknown,took?:Row){
  return engine<{rows:Row[];history:unknown;trophies:Trophy[]}>({op:'rows',snapshot,marks,history,took});
}
export function preference(key:string, fallback:string){
  try { return localStorage.getItem(key==='theme'?'diffround.theme.v1':'diffround-'+key) ?? fallback; } catch {return fallback;}
}
export function save(key:string,value:string){
  try {localStorage.setItem(key==='theme'?'diffround.theme.v1':'diffround-'+key,value);} catch { /* storage disabled */ }
}
export interface Prompts {review:string;explain:string}
export interface Trophy {name:string;description:string;value:number;goal:number;unlocked:boolean}
