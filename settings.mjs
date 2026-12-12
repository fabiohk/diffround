// Settings come from DIFFROUND_* environment variables. The REVIEWBATON_*
// names from before the rename still work when the new one is not set.
export const PREFIX='DIFFROUND_';
export const LEGACY_PREFIX='REVIEWBATON_';

export function settingName(name,env=process.env){
  return env[PREFIX+name]===undefined&&env[LEGACY_PREFIX+name]!==undefined?LEGACY_PREFIX+name:PREFIX+name;
}

export function setting(name,env=process.env){
  return env[settingName(name,env)];
}
