// Trusted disposable child-process test driver; IPC only, no HTTP server, no ports.
import { PersistentLab } from './lab.mjs';

const [run, scenario, mode] = process.argv.slice(2);
let lab;
try {
  lab = new PersistentLab(run, scenario, mode === 'create');
  process.send({ type: 'ready', pid: process.pid, node: process.version });
} catch (error) { process.send({ type: 'fatal', error: error.message }); process.exitCode = 1; process.disconnect(); }
const checkpoint = async (message, phase) => {
  if (message.stopAt !== phase) return;
  process.send({ type: 'checkpoint', requestId: message.id, phase, pid: process.pid });
  await new Promise(() => {}); // Parent kills THIS test process; no graceful store close.
};
if (lab) process.on('message', async message => {
  const { cmd, args = [], id } = message;
  try {
    let result;
    if (cmd === 'flow') {
      const [job, lease, copy] = args;
      await checkpoint(message, 'before-intent');
      const step = lab.begin(job, lease, copy);
      if (step.state === 'DESTRUIDA_VERIFICADA_SIMULADA') result = step;
      else {
        await checkpoint(message, 'after-intent');
        lab.dispatch(job, lease, copy, message.outcome ?? 'EFFECT_PROVEN');
        await checkpoint(message, 'after-effect');
        if (message.commitFault) lab.store.failNextCommit = true;
        lab.acknowledge(job, lease, copy);
        await checkpoint(message, 'after-ack');
        result = lab.verify(job, lease, copy);
        await checkpoint(message, 'after-verify');
      }
    } else if (cmd === 'finish') {
      result = lab.closeJob(...args); await checkpoint(message, 'after-close');
    } else if (['initialize', 'prepare', 'reserve', 'claim', 'begin', 'dispatch', 'acknowledge', 'verify', 'inspect', 'inject', 'reauthorize', 'closeJob'].includes(cmd)) result = lab[cmd](...args);
    else if (cmd === 'shutdown') { lab.close(); process.send({ type: 'result', id, value: { closed: true } }, () => process.disconnect()); return; }
    else throw Error('COMANDO_NO_ADMITIDO');
    process.send({ type: 'result', id, value: result });
  } catch (error) { process.send({ type: 'result', id, error: error.message }); }
});
