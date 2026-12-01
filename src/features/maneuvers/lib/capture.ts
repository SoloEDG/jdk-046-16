import type { FlightFrame, PortId } from '../../../shared/document';
import { length, sub } from '../../../shared/geometry';
import { port } from '../../orbits/model/ports';
import { portState } from '../../orbits/lib/ephemeris';

export function proximity(frame: FlightFrame, target: PortId) {
  const body = portState(target, frame.time);
  return {
    distance: length(sub(frame.position, body.position)),
    relativeSpeed: length(sub(frame.velocity, body.velocity)),
  };
}

export function canDock(frame: FlightFrame, target: PortId) {
  const station = port(target);
  const { distance, relativeSpeed } = proximity(frame, target);
  return distance <= station.captureRadius && relativeSpeed <= station.captureSpeed;
}

/** 交会余量标量：<= 0 表示同时满足捕获半径与相对速度阈值，可用于二分精修到港时刻 */
export function dockMargin(frame: FlightFrame, target: PortId): number {
  const station = port(target);
  const { distance, relativeSpeed } = proximity(frame, target);
  return Math.max(distance / station.captureRadius - 1, relativeSpeed / station.captureSpeed - 1);
}
