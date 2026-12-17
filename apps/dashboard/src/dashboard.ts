import { workspaceRows, inboxSection, inboxGroup } from '../../../workspace.mjs';
import { demoSnapshot } from '../../../sources.mjs';
import { demo } from '../../../demo.mjs';

export type Action = 'take' | 'return' | 'hide' | 'restore';
export interface Row {
  key:string; repo:string; number:number; title:string; reason:string;
  instance:string; stack:string; author:string; authorLabel?:string;
  identity:{provider:string}; section:string; group:string;
  size?:{files:number; additions:number; deletions:number};
  age?:number; churn?:number; ci:string; webUrl?:string;
  hidden:boolean; taken:boolean; pending:boolean; yours:boolean;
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
export const initial = demoSnapshot(demo);
export function offlineRows(data:typeof initial, marks:Marks):Row[] {
  return workspaceRows(data,{local:marks}).map((row:Row)=>{
    const section=inboxSection(row);
    return {...row,section,group:inboxGroup(row,section)};
  });
}
export function preference(key:string, fallback:string){
  try { return localStorage.getItem('diffround-'+key) ?? fallback; } catch {return fallback;}
}
export function save(key:string,value:string){
  try {localStorage.setItem('diffround-'+key,value);} catch { /* storage disabled */ }
}
export interface Prompts {review:string;explain:string}
export interface Trophy {name:string;description:string;value:number;goal:number;unlocked:boolean}
