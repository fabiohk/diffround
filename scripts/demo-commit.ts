// Produce the GitHub API request separately so generation can be tested offline.
import { readFileSync, readdirSync } from 'node:fs';

const { GITHUB_SHA: expectedHeadOid, GITHUB_REPOSITORY: repositoryNameWithOwner } = process.env;
if (!expectedHeadOid || !repositoryNameWithOwner)
  throw new Error('Missing GitHub workflow context');
const additions = readdirSync('docs/demo')
  .filter((name) => /^dashboard(?:-[a-z-]+)?\.png$|^dashboard\.gif$/.test(name))
  .map((name) => {
    const path = 'docs/demo/' + name;
    return { path, contents: readFileSync(path, 'base64') };
  });
console.log(
  JSON.stringify({
    query: `mutation Publish($input: CreateCommitOnBranchInput!) {
    createCommitOnBranch(input: $input) { commit { oid url } }
  }`,
    variables: {
      input: {
        branch: { repositoryNameWithOwner, branchName: 'main' },
        expectedHeadOid,
        message: { headline: 'docs(demos): refresh dashboard recordings' },
        fileChanges: { additions },
      },
    },
  }),
);
