import { defaultEngine, defaultOperatingPoint } from '../src/physics/engine/config';
import { SingleCylinderSim } from '../src/physics/engine/singleCylinder';
const cfg = defaultEngine();
const op = defaultOperatingPoint();
const t0 = performance.now();
const sim = new SingleCylinderSim(cfg, op);
for (let i = 0; i < 12; i++) {
  // cycle-to-cycle convergence of the default engine at 3000 1/min WOT
  const r = sim.runCycle(false);
  console.log(i, (r.imepNet/1e5).toFixed(3), 'VE', r.volEff.toFixed(3), 'res', r.residual.toFixed(3), 'pmax', (r.pMax/1e5).toFixed(1), '@', r.thetaPMax, 'Texh', (r.Texh-273).toFixed(0), 'Eclos', r.energyClosure.toExponential(2), 'mclos', r.massClosure.toExponential(2), 'lam', r.lambdaTrapped.toFixed(3));
}
const t1 = performance.now();
console.log('ms/cycle', ((t1-t0)/12).toFixed(1));
const r = sim.runCycle(true);
console.log({ ...r, trace: undefined, burn: r.burn && { ...r.burn, wiebe: r.burn.wiebe } });
