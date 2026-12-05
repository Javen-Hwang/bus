import {readFile} from 'node:fs/promises';
import {planTargets,missingReservations} from './planner.mjs';
try {
  const args=process.argv.slice(2);
  if (!(args.length===1 && args[0]==='--targets') && !(args.length===2 && args[0]==='--snapshot')) throw Error('Live website integration is not implemented; booking disabled.');
  const config=JSON.parse(await readFile('private/config.json','utf8'));
  const now=new Date();
  const result=args[0]==='--targets'?planTargets(config,now):missingReservations(config,JSON.parse(await readFile(args[1],'utf8')),now);
  console.log(JSON.stringify(result,null,2));
} catch(e) { console.error('Planner stopped:',e.message); process.exitCode=1; }
