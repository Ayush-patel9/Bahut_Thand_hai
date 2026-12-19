// Exact open tour for a depot and up to six stops. Input costs are seconds.
export function bestRoute(matrix, limits) {
  const n=limits.length;
  if(n<1||n>6||matrix.length!==n+1)throw Error('Choose one to six stops.');
  let best=null;
  function visit(path,elapsed){
    if(best && elapsed>=best.seconds)return;
    if(path.length===n+1){best={path,seconds:elapsed};return;}
    for(let i=1;i<=n;i++){
      if(path.includes(i))continue;
      const cost=matrix[path.at(-1)]?.[i];
      if(!Number.isFinite(cost)||cost<0||elapsed+cost>limits[i-1])continue;
      visit([...path,i],elapsed+cost);
    }
  }
  visit([0],0);
  return best;
}

export function summary(state,item){
  const lines=state.requests.filter(r=>r.item===item && !r.stale && r.quantity>0);
  const urgent=lines.filter(r=>r.priority==='Urgent' && r.outstanding);
  const regions=new Map();
  for(const r of lines)regions.set(r.area,(regions.get(r.area)||0)+r.outstanding);
  return {
    regions:[...regions].sort((a,b)=>b[1]-a[1]),
    waiting:Math.round(Math.max(0,...urgent.map(r=>Date.parse(state.checkedAt)-Date.parse(r.createdAt)))/60000),
    received:lines.reduce((n,r)=>n+r.delivered,0),
    open:lines.reduce((n,r)=>n+r.outstanding,0),
    extra:lines.reduce((n,r)=>n+Math.max(0,r.delivered-r.quantity),0),
    floor:lines.length?Math.round(100*Math.min(...lines.map(r=>Math.min(1,r.delivered/r.quantity)))):null,
  };
}
