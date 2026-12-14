// Shared rules that turn each provider's review history into the same facts the queue reads.
const time=value=>Date.parse(value)||0;
const who=value=>String(value??'').trim().toLowerCase();

// The head a reviewer saw: the newest push at or before the review. Unknown when no push is that old.
export function headAt(pushes,at){
  const moment=time(at);
  let best=null;
  for(const push of pushes)if(push.sha&&time(push.at)<=moment&&(!best||time(push.at)>=time(best.at)))best=push;
  return best?.sha??null;
}

// Proves that head descends from older through single-parent commits only, like a GitHub comparison.
export function chainFromParents(commits,older,head,limit=250){
  const bySha=new Map(commits.map(c=>[c.sha,c]));
  const chain=[head];
  let current=head;
  while(current!==older){
    const commit=bySha.get(current);
    if(!commit||commit.parents.length!==1||chain.length>limit)return [];
    current=commit.parents[0];
    if(chain.includes(current))return [];
    chain.push(current);
  }
  return chain.length>1?chain.reverse():[];
}

// An approval or change request that was later withdrawn still means the person looked: it becomes a comment.
export function withdrawn(reviews,stillHolds){
  return reviews.map(r=>['APPROVED','CHANGES_REQUESTED'].includes(r.state)&&!stillHolds(r)?{...r,state:'COMMENTED'}:r);
}

// A review request is outstanding until the person reviews; providers that keep reviewers listed are trimmed here.
export const outstanding=(listed,reviews)=>listed.filter(name=>!reviews.some(r=>who(r.by)===who(name)));
