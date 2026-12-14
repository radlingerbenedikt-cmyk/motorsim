/**
 * Calibrates the full-load spark table of the engine presets (knock-limited MBT) and
 * prints the full-load curve against the manufacturer's figures.
 *   npx tsx scripts/calibratePresets.ts [presetId …]
 */
import { ENGINE_PRESETS } from '../src/physics/presets/presets';
import { presetFullLoadCurve } from '../src/physics/validation/presets';

const ids = process.argv.slice(2);
for (const p of ENGINE_PRESETS.filter((x) => ids.length === 0 || ids.includes(x.id))) {
  console.log(`\n== ${p.name} (${p.reference.powerKW} kW @ ${p.reference.powerRpm}, ${p.reference.torqueNm} Nm)`);
  const c = presetFullLoadCurve(p, {
    searchSpark: true,
    onPoint: (pt) =>
      console.log(
        `${pt.rpm}\tZW ${pt.spark.toFixed(1)}\tM ${pt.torque.toFixed(1)} Nm\tP ${(pt.power / 1000).toFixed(1)} kW\tλ_L ${pt.volEff.toFixed(3)}\tbe ${pt.bsfc.toFixed(0)} g/kWh\tLD ${(pt.boost / 1e5).toFixed(2)} bar\tklopf ${pt.knock}`,
      ),
  });
  console.log(`P_max ${c.maxPower.kW.toFixed(1)} kW (${(c.powerError * 100).toFixed(1)} %)  M_max ${c.maxTorque.Nm.toFixed(0)} Nm (${(c.torqueError * 100).toFixed(1)} %)`);
  console.log('sparkTable: [' + c.points.map((pt) => `[${pt.rpm}, ${Math.round(pt.spark)}]`).join(', ') + ']');
}
