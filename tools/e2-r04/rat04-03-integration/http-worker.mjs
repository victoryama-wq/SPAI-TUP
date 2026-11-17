import { connect } from './connection.mjs';
import { createService } from '../rat04-03-ui/service.mjs';
import { serve } from '../rat04-03-ui/server.mjs';
const c=JSON.parse(process.argv[2]),env=connect(c);
let release;
const svc=await createService(env,{run:c.run,scenario:c.scenario,checkpoint:async(phase,data)=>{
  // Parent-only crash boundary, not an HTTP switch or application capability.
  if(c.stopAt===phase){process.send?.({type:'checkpoint',phase,pid:process.pid,...data});await new Promise(ok=>release=ok);}
}});
const web=await serve(env,svc,c.port??0);
process.send?.({type:'ready',pid:process.pid,origin:web.origin});
console.log(JSON.stringify({origin:web.origin,pid:process.pid,mode:'SIMULATION_ONLY_PERSISTENT_LOCAL'}));
async function stop(){await web.stop();svc.close();await env.close();process.disconnect?.();}
process.once('SIGTERM',stop);process.once('SIGINT',stop);
process.on('message',m=>{if(m.type==='shutdown')void stop();if(m.type==='continue-checkpoint'){release?.();release=null;}});
