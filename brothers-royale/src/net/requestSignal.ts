/** Timeout cancelable compatible con Safari/iOS y WebViews sin AbortSignal.any/timeout. */
export function requestSignal(timeoutMs:number,parent?:AbortSignal):{signal:AbortSignal;dispose:()=>void}{
  const controller=new AbortController();
  const abort=()=>controller.abort(parent?.reason);
  if(parent?.aborted)abort();else parent?.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(()=>controller.abort(),timeoutMs);
  return {signal:controller.signal,dispose(){clearTimeout(timer);parent?.removeEventListener('abort',abort);}};
}
