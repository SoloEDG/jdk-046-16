import type { FlightFrame, NozzleTelemetry, Voyage } from '../../../shared/document';
import { blend, mix } from '../../../shared/geometry';

function sampleNozzles(before: readonly NozzleTelemetry[] | undefined, after: readonly NozzleTelemetry[] | undefined, fraction: number): readonly NozzleTelemetry[] | undefined {
  if (!before || !after) return after ?? before;
  return after.map((a, i) => {
    const b = before.find(item => item.id === a.id) ?? before[i] ?? a;
    return {
      id: a.id,
      thrust: mix(b.thrust, a.thrust, fraction),
      targetThrust: a.targetThrust,
      temperature: mix(b.temperature, a.temperature, fraction),
      derate: mix(b.derate, a.derate, fraction),
      firing: fraction < 0.5 ? b.firing : a.firing,
      flameoutCause: a.flameoutCause ?? b.flameoutCause,
      flameoutTime: a.flameoutTime ?? b.flameoutTime,
      fuelUsed: mix(b.fuelUsed, a.fuelUsed, fraction),
      burnTime: mix(b.burnTime, a.burnTime, fraction),
    };
  });
}

export function sampleVoyage(voyage: Voyage, time: number): FlightFrame {
  const { frames } = voyage;
  const index = frames.findIndex(frame => frame.time >= time);
  if (index === -1) return frames.at(-1)!;
  const after = frames[index];
  if (index === 0 || after.time === time) return after;
  const before = frames[index - 1];
  const fraction = (time - before.time) / (after.time - before.time);
  return {
    time,
    position: blend(before.position, after.position, fraction),
    velocity: blend(before.velocity, after.velocity, fraction),
    fuel: mix(before.fuel, after.fuel, fraction),
    mass: mix(before.mass, after.mass, fraction),
    nozzles: sampleNozzles(before.nozzles, after.nozzles, fraction),
  };
}
