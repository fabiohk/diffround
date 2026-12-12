import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, writeFile, chmod } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanCredential, credentialEnvironment, credentialSource, readCredentials, saveCredential } from './credential-store.mjs';
import { credentialStatus } from './connectors/index.mjs';

async function place(t){
  const dir=await mkdtemp(join(tmpdir(),'diffround-tokens-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return join(dir,'profile','credentials.json');
}

test('saved tokens live in a private file and can be forgotten',async t=>{
  const file=await place(t);
  assert.deepEqual(await readCredentials({file}),{});
  await saveCredential('gitlab',{token:'glpat-fictional-123',login:'voce'},{file,now:()=>new Date('2026-12-12T12:00:00Z')});
  await saveCredential('bitbucket',{token:'ATATT-fictional-456',email:'voce@exemplo.com'},{file});
  const saved=await readCredentials({file});
  assert.deepEqual(saved.gitlab,{token:'glpat-fictional-123',login:'voce',savedAt:'2026-12-12T12:00:00.000Z'});
  assert.equal(saved.bitbucket.email,'voce@exemplo.com');
  if(process.platform!=='win32'){
    assert.equal((await stat(file)).mode&0o777,0o600);
    await chmod(file,0o644);
    await assert.rejects(readCredentials({file}),/chmod 600/);
    await chmod(file,0o600);
  }
  await saveCredential('gitlab',null,{file});
  await saveCredential('bitbucket',null,{file});
  assert.equal(existsSync(file),false,'the file goes away with the last token');
});

test('a broken token file is refused instead of half read',async t=>{
  const file=await place(t);
  await saveCredential('github',{token:'ghp_fictional_token'},{file});
  await writeFile(file,'{"version":1,"github":{"token":"a b"}}',{mode:0o600});
  await assert.rejects(readCredentials({file}),/credentials\.json/);
});

test('pasted tokens are checked before anything is tested',()=>{
  assert.deepEqual(cleanCredential('github',{token:'  ghp_fictional_token \n'}),{token:'ghp_fictional_token'});
  assert.throws(()=>cleanCredential('github',{token:'short'}),/inteiro/);
  assert.throws(()=>cleanCredential('github',{token:'ghp_fictional\u0000token'}),/inteiro/);
  assert.throws(()=>cleanCredential('svn',{token:'ghp_fictional_token'}),/Escolha/);
  assert.throws(()=>cleanCredential('bitbucket',{token:'ATATT-fictional-456',email:'not-an-email'}),/e-mail/);
  assert.deepEqual(cleanCredential('bitbucket',{token:'ATATT-fictional-456',email:''}),{token:'ATATT-fictional-456'});
});

test('a token in the terminal wins over a saved one',async()=>{
  const saved={github:{token:'ghp_saved_token'},bitbucket:{token:'ATATT-saved-token',email:'voce@exemplo.com'}};
  const fromFile=credentialEnvironment(saved,{});
  assert.equal(fromFile.DIFFROUND_GITHUB_TOKEN,'ghp_saved_token');
  assert.equal(fromFile.DIFFROUND_BITBUCKET_EMAIL,'voce@exemplo.com');
  assert.equal(credentialSource('github',saved,{}),'saved');
  const terminal={DIFFROUND_GITHUB_TOKEN:'ghp_terminal_token',REVIEWBATON_BITBUCKET_TOKEN:'old-name-token'};
  const both=credentialEnvironment(saved,terminal);
  assert.equal(both.DIFFROUND_GITHUB_TOKEN,'ghp_terminal_token');
  assert.equal(both.DIFFROUND_BITBUCKET_TOKEN,undefined,'the old variable name still counts as the terminal');
  assert.equal(credentialSource('github',saved,terminal),'terminal');
  assert.equal(credentialSource('gitlab',saved,terminal),null);
  const status=await credentialStatus({env:fromFile});
  assert.equal(status.bitbucket.found,true);
  assert.doesNotMatch(JSON.stringify(status),/ATATT/);
});
