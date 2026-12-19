import type { Row } from './dashboard';

export interface QueueFilters {
  query: string;
  repo: string;
  origin: string;
  sort: 'priority' | 'oldest' | 'size';
}

export function defaultFilters(): QueueFilters {
  return { query: '', repo: '', origin: '', sort: 'priority' };
}

export function filterQueue(rows: Row[], filters: QueueFilters) {
  const query = filters.query.trim().toLowerCase();
  const matches = rows.filter((row) => {
    if (filters.repo && filters.repo !== row.repo) return false;
    if (filters.origin && filters.origin !== row.instance) return false;
    if (!query) return true;
    const fields = [row.repo, '#' + row.number, row.title, row.stack, row.author, row.authorLabel];
    return fields.join(' ').toLowerCase().includes(query);
  });

  // The engine already supplies priority order. Unknown ages and sizes sort last.
  if (filters.sort === 'oldest') matches.sort((a, b) => (b.age ?? -1) - (a.age ?? -1));
  if (filters.sort === 'size')
    matches.sort((a, b) => (a.churn ?? Infinity) - (b.churn ?? Infinity));
  return matches;
}

export function nextReview(rows: Row[]) {
  const returning = rows.find((row) => !row.yours && row.lane === 'again');
  return returning ?? rows.find((row) => !row.yours);
}
