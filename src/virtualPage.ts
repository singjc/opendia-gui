/** Bounded virtual pages stay mounted while the next native/worker page loads. */
export type VirtualPage={offset:number;rows:readonly unknown[]};

export function pageContainsViewport(page:VirtualPage|null,top:number,visible:number,total:number):boolean {
  if(!page)return false;
  return page.offset<=top&&page.offset+page.rows.length>=Math.min(total,top+visible);
}

export function pageNeedsRefresh(page:VirtualPage|null,top:number,visible:number,margin:number,total:number):boolean {
  if(!page)return true;
  return page.offset>Math.max(0,top-margin)
    ||page.offset+page.rows.length<Math.min(total,top+visible+margin);
}
