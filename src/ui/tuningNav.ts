import { useStore } from '../state/store';
import type { KnobTarget } from '../physics/tuning/advisor';
import type { TableId } from '../physics/ecu/config';

/** jump to the place an adjustment is made */
export function goToKnob(t: KnobTarget) {
  const s = useStore.getState();
  if (t.kind === 'ecuTable') s.set({ tab: 'ecu', ecuTable: t.table as TableId });
  else if (t.kind === 'ecuSettings') s.set({ tab: 'ecu' });
  else if (t.kind === 'engine' && t.place.startsWith('Motor-Builder')) s.set({ tab: 'builder' });
  else if (t.kind === 'engine') {
    // side menu: visible on every tab except ECU, training, course and dashboard
    if (['ecu', 'training', 'dashboard', 'course'].includes(s.tab)) s.set({ tab: 'dyno' });
  } else s.set({ tab: 'dyno' });
}
