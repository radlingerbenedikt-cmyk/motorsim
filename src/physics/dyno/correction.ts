/**
 * Power correction to standard reference conditions.
 *
 * A dyno measures the power the engine delivers in the test cell air. To compare
 * runs made on different days, the observed power is multiplied by a correction
 * factor CF that refers it to standard air (P_corr = CF · P_obs, likewise torque).
 *
 * DIN 70020 (1986, withdrawn but still common in Germany for "PS (DIN)"):
 *   CF = (1013 hPa / p) · (T / 293 K)^0.5
 *   p = total barometric pressure (water vapour included), T = intake air temperature.
 *
 * EWG 80/1269 (as amended by 88/195/EWG; technically identical to ISO 1585):
 *   reference 99 kPa DRY air pressure and 298 K.
 *   Spark ignition:  α_a = (99/p_d)^1.2 · (T/298)^0.6
 *   Compression ignition: α_d = f_a^f_m with
 *     f_a = (99/p_d) · (T/298)^0.7                 naturally aspirated / mech. supercharged
 *     f_a = (99/p_d)^0.7 · (T/298)^1.5             turbocharged (with or without charge-air cooling)
 *     f_m = 0.036 · q/r − 1.14, limited to 0.2 … 1.2
 *     q   = fuel delivery [mg per cycle per litre swept volume], r = boost pressure ratio
 *   The correction is only valid for 0.93 ≤ α ≤ 1.07 (SI) resp. 0.9 ≤ α_d ≤ 1.1 (CI)
 *   and for test conditions 288 K ≤ T ≤ 308 K, 80 kPa ≤ p_d ≤ 110 kPa (SI).
 *
 * SAE J1349 (2004 and later, "SAE net"): reference 99 kPa dry, 25 °C.
 *   Spark ignition: CF = 1.18 · (99/p_d) · (T/298)^0.5 − 0.18
 *   (the −0.18 term assumes 85 % mechanical efficiency: friction is not corrected).
 *   Compression ignition: same f_a^f_m form as ISO 1585.
 *   Validity: 0.96 ≤ CF ≤ 1.04 is recommended; outside the test should be repeated.
 *
 * Sources: DIN 70020 (Deutsches Institut für Normung); Richtlinie 80/1269/EWG und
 * 88/195/EWG Anhang I; ISO 1585:1992; SAE J1349 (Aug. 2004); Martyr & Plint,
 * "Engine Testing", 4th ed., ch. 13 (Butterworth-Heinemann); Heywood ch. 2.12.
 *
 * Dry pressure p_d = p − φ · p_sat(T) with p_sat after Magnus (thermo/air.ts).
 */
import { saturationPressure } from '../thermo/air';

export type CorrectionStandard = 'none' | 'DIN70020' | 'EWG80/1269' | 'SAEJ1349';

export const STANDARD_NAMES: Record<CorrectionStandard, string> = {
  none: 'unkorrigiert',
  DIN70020: 'DIN 70020',
  'EWG80/1269': 'EWG 80/1269 (ISO 1585)',
  SAEJ1349: 'SAE J1349',
};

export interface CorrectionInput {
  /** total barometric pressure [Pa] */
  p: number;
  /** intake air temperature [K] */
  T: number;
  /** relative humidity 0…1 */
  rh: number;
  ignition: 'si' | 'ci';
  /** only for CI engines */
  turbocharged?: boolean;
  /** CI only: fuel delivery [mg / (cycle · litre swept volume)] */
  q?: number;
  /** CI only: boost pressure ratio p_charge/p_ambient (1 for naturally aspirated) */
  r?: number;
}

export interface CorrectionResult {
  cf: number;
  /** dry air pressure used [Pa] */
  pDry: number;
  valid: boolean;
  note: string;
}

export function dryPressure(p: number, T: number, rh: number): number {
  return p - rh * saturationPressure(T);
}

function ciFactor(pdK: number, T: number, c: CorrectionInput): { a: number; fm: number } {
  const fa = c.turbocharged ? Math.pow(99 / pdK, 0.7) * Math.pow(T / 298, 1.5) : (99 / pdK) * Math.pow(T / 298, 0.7);
  const q = c.q ?? 0;
  const r = Math.max(c.r ?? 1, 1);
  const fm = Math.min(1.2, Math.max(0.2, (0.036 * q) / r - 1.14));
  return { a: Math.pow(fa, fm), fm };
}

export function correctionFactor(std: CorrectionStandard, c: CorrectionInput): CorrectionResult {
  const pd = dryPressure(c.p, c.T, c.rh);
  const pdK = pd / 1000;
  const T = c.T;
  if (std === 'none') return { cf: 1, pDry: pd, valid: true, note: '' };
  if (std === 'DIN70020') {
    const cf = (101300 / c.p) * Math.sqrt(T / 293);
    return { cf, pDry: pd, valid: true, note: 'Bezug 1013 hPa (gesamt), 20 °C' };
  }
  if (std === 'EWG80/1269') {
    if (c.ignition === 'si') {
      const cf = Math.pow(99 / pdK, 1.2) * Math.pow(T / 298, 0.6);
      const inRange = T >= 288 && T <= 308 && pdK >= 80 && pdK <= 110;
      const valid = cf >= 0.93 && cf <= 1.07 && inRange;
      return {
        cf,
        pDry: pd,
        valid,
        note: valid ? 'Bezug 99 kPa trocken, 25 °C' : 'außerhalb des Gültigkeitsbereichs (0,93 ≤ α ≤ 1,07; 15–35 °C; 80–110 kPa)',
      };
    }
    const { a, fm } = ciFactor(pdK, T, c);
    const valid = a >= 0.9 && a <= 1.1;
    return { cf: a, pDry: pd, valid, note: `Diesel: f_m = ${fm.toFixed(2)}${valid ? '' : ', außerhalb 0,9 ≤ α ≤ 1,1'}` };
  }
  // SAE J1349
  if (c.ignition === 'si') {
    const cf = 1.18 * (99 / pdK) * Math.sqrt(T / 298) - 0.18;
    const valid = cf >= 0.96 && cf <= 1.04;
    return { cf, pDry: pd, valid, note: valid ? 'Bezug 99 kPa trocken, 25 °C' : 'CF außerhalb 0,96 … 1,04: Messung bei Normnähe wiederholen' };
  }
  const { a, fm } = ciFactor(pdK, T, c);
  const valid = a >= 0.9 && a <= 1.1;
  return { cf: a, pDry: pd, valid, note: `Diesel: f_m = ${fm.toFixed(2)}` };
}
