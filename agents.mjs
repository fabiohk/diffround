// Opening a PR's instruction in a coding agent. Nothing here runs an agent: it builds a link the
// operating system hands to the app, or a command the person copies and runs themselves.
// Formats checked against each tool's own docs (Dec 2026):
// - Claude Code: claude-cli://open?cwd=&repo=&q= (q up to 5,000 characters, prompt pre-filled, not sent)
// - Claude Desktop: claude://code/new?q=&folder= (q truncated near 14,000; Desktop confirms the folder)
// - Codex CLI: codex [-C dir] [-s read-only|workspace-write] [-a on-request] [PROMPT]
// - Codex app: codex://new?prompt=&path= (prompt pre-filled, not sent; path must be an absolute folder)
// - opencode: opencode [project] --agent plan --prompt PROMPT (plan is opencode's built-in agent that doesn't edit)
// Codex and opencode have no link that opens their terminal app, so the local dashboard can open a terminal
// with the same command instead (terminal.mjs).
export const agentTargets = {
  'claude-code': {name:'Claude Code', limit:5000},
  'claude-desktop': {name:'Claude Desktop', limit:14000},
  codex: {name:'Codex', limit:8000},
  opencode: {name:'opencode'}
};
const agentQuote = value => "'" + String(value).replace(/'/g, "'\"'\"'") + "'";
// An absolute local path with no parent segments or invisible characters; anything else is ignored.
export function agentFolder(dir) {
  if (typeof dir !== 'string') return '';
  const value = dir.trim();
  if (!value || value.length > 1024) return '';
  if (!(value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value))) return '';
  if (value.startsWith('//') || value.startsWith('\\\\') || /(^|[\\/])\.\.([\\/]|$)/.test(value)) return '';
  if (/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/.test(value)) return '';
  return value;
}
const agentSlug = value => typeof value === 'string' && /^[a-z\d][a-z\d-]{0,38}\/[a-z\d_.-]{1,100}$/i.test(value) ? value : '';

// The instruction already asks for read-only work; the commands also start each agent in its read-only or plan mode.
export function agentLaunch(target, {prompt, dir = '', repo = '', provider = ''}) {
  if (!Object.hasOwn(agentTargets, target)) throw new TypeError('Agente desconhecido.');
  if (typeof prompt !== 'string' || !prompt.trim()) throw new TypeError('Instrução vazia.');
  const folder = agentFolder(dir);
  const {name, limit} = agentTargets[target];
  const tooLong = limit && prompt.length > limit;
  const result = {target, name, link: null, app: null, command: null, note: ''};
  if (target === 'claude-code') {
    const params = new URLSearchParams();
    if (folder) params.set('cwd', folder);
    else if (provider === 'github' && agentSlug(repo)) params.set('repo', repo);
    params.set('q', prompt);
    if (!tooLong) result.link = 'claude-cli://open?' + params.toString().replace(/\+/g, '%20');
    result.command = (folder ? 'cd ' + agentQuote(folder) + ' && ' : '') + 'claude --permission-mode plan ' + agentQuote(prompt);
    result.note = folder ? '' : provider === 'github' ? 'Sem pasta local: o Claude Code abre o último clone deste repositório em que você rodou claude.' :
      'Sem pasta local: o Claude Code abre na sua pasta pessoal.';
  } else if (target === 'claude-desktop') {
    const params = new URLSearchParams({q: prompt});
    if (folder) params.set('folder', folder);
    if (!tooLong) result.link = 'claude://code/new?' + params.toString().replace(/\+/g, '%20');
    result.note = folder ? 'O Claude Desktop pede confirmação antes de usar a pasta.' : 'Sem pasta local: escolha a pasta no Claude Desktop.';
  } else if (target === 'codex') {
    const params = new URLSearchParams({prompt});
    if (folder) params.set('path', folder);
    if (!tooLong) result.app = 'codex://new?' + params.toString().replace(/\+/g, '%20');
    result.command = 'codex ' + (folder ? '-C ' + agentQuote(folder) + ' ' : '') +
      '-s read-only -a on-request ' + agentQuote(prompt);
  } else {
    result.command = 'opencode ' + (folder ? agentQuote(folder) + ' ' : '') + '--agent plan --prompt ' + agentQuote(prompt);
  }
  if (tooLong && target !== 'codex') result.note = 'A instrução passa do limite de ' + limit + ' caracteres do link. Use o comando ou copie a instrução.';
  return result;
}
