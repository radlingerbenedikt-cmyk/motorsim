import { useStore } from '../../state/store';

/* ------------------------------------------------------------------ */
/* live corrections: what did the ECU do and why                       */

function Row({ k, v, why }: { k: string; v: string; why?: string }) {
  return (
    <div className="flex justify-between gap-2 border-b border-slate-800/70 py-0.5">
      <span className="text-slate-400">{k}</span>
      <span className="text-right font-mono text-slate-100" title={why}>
        {v}
      </span>
    </div>
  );
}

const sgn = (v: number, d = 1) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`;

export function EcuLivePanel() {
  const l = useStore((s) => s.ecuLive);
  const running = useStore((s) => s.dynoRunning);
  if (!l)
    return (
      <div className="mb-4 rounded border border-slate-800 p-2 text-slate-400">
        <div className="mb-1 font-semibold text-slate-200">Live: Was macht die ECU – und warum?</div>
        Prüfstandslauf mit eingeschalteter ECU starten (Reiter Prüfstand → „ECU steuert Motor“), dann erscheinen hier alle Eingänge, Korrekturen und Ausgänge.
      </div>
    );
  const i = l.info;
  const s = l.sensors;
  const sparkSum = i.sparkIat + i.sparkClt + i.sparkIdle + i.sparkLimiter + (i.sparkTorque ?? 0);
  return (
    <div className="mb-4 rounded border border-emerald-900 bg-emerald-950/20 p-2" data-testid="ecu-live">
      <div className="mb-1 font-semibold text-emerald-300">Live: Was macht die ECU – und warum? {running ? '' : '(letzter Stand)'}</div>
      <div className="mb-1 mt-2 text-[11px] uppercase text-slate-500">Sensoren</div>
      <Row k="Drehzahl" v={`${s.rpm.toFixed(0)} 1/min`} />
      <Row k="Saugrohrdruck / Baro" v={`${s.map.toFixed(1)} / ${s.baro.toFixed(1)} kPa`} />
      <Row k="Drosselklappe / Pedal" v={`${s.tps.toFixed(1)} / ${s.pedal.toFixed(0)} %`} />
      <Row k="LMM-Spannung" v={`${s.mafVolt.toFixed(2)} V`} />
      <Row k="Ansaugluft / Kühlmittel" v={`${s.iat.toFixed(0)} / ${s.clt.toFixed(0)} °C`} />
      <Row k="Lambda (Breitband)" v={s.lambda.toFixed(3)} />
      <Row k="Batterie" v={`${s.vbat.toFixed(1)} V`} />

      <div className="mb-1 mt-2 text-[11px] uppercase text-slate-500">Luft & Kraftstoff</div>
      <Row k="Luftmasse (Modell)" v={`${i.airMass.toFixed(0)} mg/Zyl`} why={`VE ${i.ve.toFixed(1)} %, Ladungstemperatur ${i.chargeTemp.toFixed(0)} °C, ${i.airflow.toFixed(1)} kg/h`} />
      <Row k="VE / rel. Füllung" v={`${i.ve.toFixed(1)} / ${i.load.toFixed(0)} %`} />
      <Row k="Ladungstemperatur" v={`${i.chargeTemp.toFixed(0)} °C`} />
      <Row k="Lambda-Soll" v={i.lambdaTarget.toFixed(3)} />
      <Row k="Warmlauf" v={`${i.warmup.toFixed(0)} %`} why="Faktor aus Kennlinie Warmlauf über Kühlmitteltemperatur" />
      <Row k="Nachstart" v={`${sgn(i.afterStart)} %`} />
      <Row k="Beschleunigung" v={`${sgn(i.accel)} %`} why={`DK-Gradient ${i.tpsDot.toFixed(0)} %/s`} />
      <Row k="Höhenkorrektur" v={`${i.baroCorr.toFixed(1)} %`} />
      <Row k={`Lambdaregelung ${i.closedLoop ? '(aktiv)' : '(aus)'}`} v={`STFT ${sgn(i.stft)} %`} />
      <Row k="Adaption" v={`LTFT ${sgn(i.ltft)} %`} />
      <Row k="Kraftstoff Soll / Befehl" v={`${i.fuelDesired.toFixed(1)} / ${i.fuelInjected.toFixed(1)} mg`} why={`Wandfilm-Schätzung ${i.filmEstimate.toFixed(1)} mg`} />
      <Row k="Einspritzzeit (inkl. Totzeit)" v={`${i.pw.toFixed(2)} ms`} why={`Totzeit ${i.deadTime.toFixed(2)} ms`} />
      <Row k="Tastverhältnis" v={`${i.duty.toFixed(0)} %${i.injectorLimit ? ' – BEGRENZT!' : ''}`} />
      <Row k="Einspritzende" v={`${i.eoi.toFixed(0)} °KW v.OT`} />

      <div className="mb-1 mt-2 text-[11px] uppercase text-slate-500">Zündung</div>
      <Row k="Basis (Kennfeld)" v={`${i.sparkBase.toFixed(1)} °`} />
      <Row k="Ansaugluftkorrektur" v={`${sgn(i.sparkIat)} °`} />
      <Row k="Kühlmittelkorrektur" v={`${sgn(i.sparkClt)} °`} />
      <Row k="Leerlaufregelung" v={`${sgn(i.sparkIdle)} °`} />
      <Row k="Begrenzer" v={`${sgn(i.sparkLimiter)} °`} />
      {i.torqueMode && <Row k="Momenteneingriff" v={`${sgn(i.sparkTorque)} °`} why={`Zündwirkungsgrad ${i.sparkEff.toFixed(2)}`} />}
      <Row k="Ergebnis" v={`${i.spark.toFixed(1)} ° v.OT (Σ Korr. ${sgn(sparkSum)} °)`} />

      <div className="mb-1 mt-2 text-[11px] uppercase text-slate-500">Funktionen</div>
      <Row k="Start" v={i.cranking ? 'Anlassen' : 'läuft'} />
      <Row k="Leerlaufregelung" v={i.idleActive ? `aktiv, Soll ${i.idleTarget.toFixed(0)} 1/min` : 'aus'} />
      <Row k="DK-Soll / Leerlaufanteil" v={`${i.throttleTarget.toFixed(1)} / ${i.idleThrottle.toFixed(2)} %`} />
      <Row k="Schubabschaltung" v={i.overrunCut ? 'AKTIV' : 'aus'} />
      <Row k="Begrenzer" v={i.limiter === 'aus' ? 'aus' : `${i.limiter} (${(i.cut * 100).toFixed(0)} % abgeschaltet)`} />
      {i.torqueMode && (
        <Row
          k="Momentenstruktur"
          v={`Wunsch ${i.torqueDemand.toFixed(0)} % / Ist ${i.torqueActual.toFixed(0)} %`}
          why={`Füllung Soll ${Number.isFinite(i.loadTarget) ? i.loadTarget.toFixed(0) : '–'} / Ist ${i.loadRel.toFixed(0)} %, Reserve ${i.torqueReserve.toFixed(0)} %, Zündwirkungsgrad ${i.sparkEff.toFixed(2)} (${sgn(i.sparkTorque)} °)`}
        />
      )}
      <Row k="Nockenwellen Ein/Aus" v={`${i.vvtIntake.toFixed(0)} / ${i.vvtExhaust.toFixed(0)} °KW`} />
      <Row k="Lüfter" v={i.fan ? 'EIN' : 'aus'} />
      {Number.isFinite(i.boostTarget) && (
        <>
          <div className="mb-1 mt-2 text-[11px] uppercase text-slate-500">Aufladung</div>
          <Row k="Ladedruck Soll / Ist" v={`${i.boostTarget.toFixed(0)} / ${s.map.toFixed(0)} kPa`} why={`Regelabweichung ${sgn(i.boostError)} kPa`} />
          <Row k="PID-Anteile P / I / D" v={`${sgn(i.boostP)} / ${sgn(i.boostI)} / ${sgn(i.boostD)} %`} />
          <Row k="WG-Tastverhältnis / VTG" v={`${i.wgDuty.toFixed(0)} % / ${i.vtgPos.toFixed(0)} % offen`} />
          <Row k="Überladedruck-Schutz" v={i.overboost ? 'ABSCHALTUNG' : 'aus'} />
          <Row k="Anti-Lag / Register" v={`${i.antiLag ? 'AKTIV' : 'aus'} / ${i.seqOpen ? '2 Lader' : '1 Lader'}`} />
        </>
      )}
      <div className="mb-1 mt-2 text-[11px] uppercase text-slate-500">Klopfregelung</div>
      <Row k="Klopfsignal je Zyl. [bar]" v={i.knockSignal.map((x) => x.toFixed(2)).join(' / ')} />
      <Row k="Rücknahme je Zyl. [°]" v={i.knockRetard.map((x) => x.toFixed(1)).join(' / ')} />
      <Row k="Zündung je Zylinder" v={l.spark.map((x) => x.toFixed(0)).join(' / ')} />
      <Row k="Einspritzzeit je Zyl. [ms]" v={l.pw.map((x) => x.toFixed(1)).join(' / ')} />
    </div>
  );
}
