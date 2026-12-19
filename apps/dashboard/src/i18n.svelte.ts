import dashboard from '../../../locales/dashboard.json';
import core from '../../../locales/core.json';
import { preference, save } from './dashboard';

type Language = 'en' | 'pt-BR';

function initialLanguage(): Language {
  const saved = preference('language', '');
  if (saved === 'en' || saved === 'pt-BR') return saved;
  return /^pt(?:-|$)/i.test(navigator.language) ? 'pt-BR' : 'en';
}

export const language = $state({ code: initialLanguage() });

export function chooseLanguage(value: string) {
  if (value !== 'en' && value !== 'pt-BR') return;
  language.code = value;
  save('language', value);
}

export function label(key: keyof typeof dashboard) {
  return language.code === 'en' ? dashboard[key] : key;
}

const messages: Record<string, string> = { ...core, ...dashboard };

export function display(text: string) {
  if (language.code === 'pt-BR') return text;
  return Object.hasOwn(messages, text) ? messages[text] : text;
}

// Core templates use {} for names, counts and other values. Only the fixed
// parts of each message are translated. Captured provider text stays literal.
const templates = Object.entries(core)
  .filter(([source]) => source.includes('{}'))
  .map(([source, translation]) => {
    const parts = source.split('{}').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return { pattern: new RegExp('^' + parts.join('(.*?)') + '$', 's'), translation };
  });

export function describe(text: string) {
  if (language.code === 'pt-BR' || Object.hasOwn(messages, text)) return display(text);
  for (const { pattern, translation } of templates) {
    const match = pattern.exec(text);
    if (!match) continue;
    let index = 1;
    return translation.replace(/\{\}/g, () => match[index++]);
  }
  return text;
}
