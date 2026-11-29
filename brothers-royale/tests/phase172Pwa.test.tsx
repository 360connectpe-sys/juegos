// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {render,cleanup,waitFor,act} from '@testing-library/react';
import {PwaUpdate} from '@/ui/components/PwaUpdate';
afterEach(()=>{cleanup();vi.unstubAllEnvs();vi.unstubAllGlobals();vi.restoreAllMocks();});
it('17.2: la PWA no consulta durante conexión/partida y desmonta todos los listeners de instalación',async()=>{
 vi.stubEnv('PROD',true);vi.stubGlobal('isSecureContext',true);
 const worker=new EventTarget(),reg=Object.assign(new EventTarget(),{installing:worker,waiting:null,active:null,update:vi.fn(async()=>{})});
 const sw=Object.assign(new EventTarget(),{controller:null,register:vi.fn(async()=>reg)});
 Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:sw});
 const removeReg=vi.spyOn(reg,'removeEventListener'),removeWorker=vi.spyOn(worker,'removeEventListener');
 let busy=true;const rendered=render(<PwaUpdate isBusy={()=>busy} server=""/>);await waitFor(()=>expect(sw.register).toHaveBeenCalled());
 await act(async()=>{await Promise.resolve();reg.dispatchEvent(new Event('updatefound'));});
 expect(reg.update).not.toHaveBeenCalled();busy=false;window.dispatchEvent(new Event('online'));expect(reg.update).toHaveBeenCalledTimes(1);
 rendered.unmount();expect(removeReg).toHaveBeenCalledWith('updatefound',expect.any(Function));expect(removeWorker).toHaveBeenCalledWith('statechange',expect.any(Function));
 delete (navigator as unknown as {serviceWorker?:unknown}).serviceWorker;
});
