// Opens Codex or opencode in a new terminal window for the local dashboard's "Abrir" button. Neither has a link
// that opens its terminal app, so the local server opens a terminal with the same read-only command the person
// could copy. The instruction and the folder go into files beside a fixed script, so no text from a PR is ever
// parsed by a shell, and the agent starts in its read-only (Codex) or plan (opencode) mode.
import { spawn } from 'node:child_process';
import { access, chmod, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import { agentFolder } from './agents.mjs';

export class TerminalError extends Error {
  constructor(message){super(message);this.name='TerminalError';}
}
export const MAX_TERMINAL_PROMPT=20000;
// What runs inside the user's own shell, so the PATH from their shell setup applies. Fixed text only.
const agentLines={
  codex:'exec codex -s read-only -a on-request -- "$DIFFROUND_PROMPT"',
  opencode:'exec opencode --agent plan --prompt "$DIFFROUND_PROMPT"'
};
export const terminalTargets=Object.keys(agentLines);
const shells=new Set(['bash','zsh','fish','sh','dash','ksh','mksh']);

export function terminalScript(target){
  if(!Object.hasOwn(agentLines,target))throw new TerminalError('Esse agente não abre no terminal.');
  return ['#!/bin/sh',
    '# Written by DiffRound for one launch. It reads the instruction and the folder from the files beside it,',
    '# removes them, and starts the agent in its read-only mode inside your usual shell.',
    'here=$(dirname "$0")',
    'DIFFROUND_PROMPT=$(cat "$here/prompt.txt"; printf x); DIFFROUND_PROMPT=${DIFFROUND_PROMPT%x}',
    'folder=$(cat "$here/folder.txt")',
    'rm -f "$here/prompt.txt" "$here/folder.txt" "$0"; rmdir "$here" 2>/dev/null',
    'export DIFFROUND_PROMPT',
    'if [ -n "$folder" ] && ! cd "$folder"; then printf \'\\nEnter para fechar.\'; read _; exit 1; fi',
    'shell=/bin/sh',
    'case "${SHELL##*/}" in '+[...shells].join('|')+') [ -x "$SHELL" ] && shell=$SHELL;; esac',
    '"$shell" -ic \''+agentLines[target]+'\'',
    'if [ $? -ne 0 ]; then printf \'\\nO agente não abriu. Confira se ele está instalado. Enter para fechar.\'; read _; fi',
    ''].join('\n');
}

// Terminal apps and how each runs one program. The script path has no spaces, so one argument is enough everywhere.
const linuxTerminals=[
  ['x-terminal-emulator',['-e']],['gnome-terminal',['--']],['kgx',['-e']],['konsole',['-e']],['xfce4-terminal',['-x']],
  ['mate-terminal',['-x']],['tilix',['-e']],['ptyxis',['--']],['kitty',[]],['alacritty',['-e']],['wezterm',['start','--']],
  ['foot',[]],['ghostty',['-e']],['xterm',['-e']]
];
async function onPath(name,env){
  for(const dir of String(env.PATH||'').split(delimiter)){
    if(!dir)continue;
    try{await access(join(dir,name),constants.X_OK);return true;}catch{}
  }
  return false;
}
export async function terminalCommand(script,{platform=process.platform,env=process.env,find=onPath}={}){
  if(!/^\/[\w./-]+$/.test(script))throw new TerminalError('Caminho inesperado para o script.');
  if(platform==='darwin')
    return ['osascript',['-e','tell application "Terminal"','-e','activate','-e','do script "'+script+'"','-e','end tell']];
  if(platform==='win32'||platform==='cygwin')return null;
  const preferred=basename(String(env.TERMINAL||''));
  const order=[...linuxTerminals.filter(([name])=>name===preferred),...linuxTerminals.filter(([name])=>name!==preferred)];
  for(const [name,args] of order)if(await find(name,env))return [name,[...args,script]];
  return null;
}

export async function openInTerminal(target,{prompt,dir='',platform=process.platform,env=process.env,run=spawn,find,
  makeDir=()=>mkdtemp(join(tmpdir(),'diffround-agent-')),cleanupMs=10*60_000}={}){
  if(!Object.hasOwn(agentLines,target))throw new TerminalError('Esse agente não abre no terminal.');
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>MAX_TERMINAL_PROMPT||prompt.includes('\0'))
    throw new TerminalError('Instrução vazia ou grande demais.');
  if(platform==='win32'||platform==='cygwin')throw new TerminalError('No Windows, use Copiar comando e cole num terminal.');
  const folder=dir?agentFolder(dir):'';
  if(dir&&!folder)throw new TerminalError('Use o caminho completo da pasta.');
  if(folder){
    let info;
    try{info=await stat(folder);}catch{info=null;}
    if(!info?.isDirectory())throw new TerminalError('Não encontrei a pasta '+folder+' neste computador.');
  }
  const home=await makeDir();
  const script=join(home,'run.sh');
  try{
    await writeFile(join(home,'prompt.txt'),prompt,{mode:0o600});
    await writeFile(join(home,'folder.txt'),folder,{mode:0o600});
    await writeFile(script,terminalScript(target),{mode:0o700});
    await chmod(script,0o700);
    const command=await terminalCommand(script,{platform,env,...(find?{find}:{})});
    if(!command)throw new TerminalError('Não achei um app de terminal. Use Copiar comando.');
    const started=await new Promise(resolve=>{
      let child;
      try{child=run(command[0],command[1],{stdio:'ignore',detached:true,env});}catch{resolve(false);return;}
      child.once('error',()=>resolve(false));
      child.once('spawn',()=>{child.unref();resolve(true);});
    });
    if(!started)throw new TerminalError('Não consegui abrir o terminal. Use Copiar comando.');
  }catch(error){
    await rm(home,{recursive:true,force:true});
    throw error;
  }
  // The script removes its files when it runs; this catches a terminal that never ran it.
  setTimeout(()=>void rm(home,{recursive:true,force:true}).catch(()=>{}),cleanupMs).unref();
  return {target,opened:true};
}
