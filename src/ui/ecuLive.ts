import type { AxisInputs } from '../physics/ecu/tables';
import type { EcuLive } from '../physics/dyno/dynoSim';

/** operating point of the ECU for the live cursor in the maps */
export function liveAxisInputs(l: EcuLive | null): AxisInputs | null {
  if (!l) return null;
  const s = l.sensors;
  return {
    rpm: s.rpm,
    map: s.map,
    tps: s.tps,
    pedal: s.pedal,
    clt: s.clt,
    iat: s.iat,
    vbat: s.vbat,
    baro: s.baro,
    mafVolt: s.mafVolt,
    airflow: l.info.airflow,
    load: l.info.load,
    tpsDot: l.info.tpsDot,
  };
}
