import { hash2i, clamp } from '../math/SeededRandom';
import { ZoneId } from './ZoneSystem';

export const ROUTE_PERIOD = 24;
export const ROUTE_WIDTH = 2.8;
export const mod = (v: number, n: number) => ((v % n) + n) % n;
export function isMainRoute(gx: number, gz: number): boolean {
  return mod(gx, ROUTE_PERIOD) === 0 || mod(gz, ROUTE_PERIOD) === 0;
}
/** Clear furniture/shift margins include the full 2.8m crown, not only its centre. */
export function nearMainRoute(gx: number, gz: number, margin = 1): boolean {
  const x = mod(gx, ROUTE_PERIOD), z = mod(gz, ROUTE_PERIOD);
  return Math.min(x, ROUTE_PERIOD - x, z, ROUTE_PERIOD - z) <= margin;
}
const triangle = (v: number) => Math.min(mod(v, 96), 96 - mod(v, 96));
/** Broad book-stair terraces: <=14cm per cell on each axis. Shared at intersections. */
export function upperTierHeight(gx: number, gz: number): number {
  return Math.max(0, .14 * (triangle(gx) + triangle(gz)) - 3.36);
}
export type AnomalyRoomKind = 'suspended_angles' | 'convergence' | 'inverted_floor';
export interface AnomalyRoom {
  key: string; gx: number; gz: number; distance: number; anticipation: number;
  inside: boolean; kind: AnomalyRoomKind;
}
export function sampleAnomalyRoom(gx: number, gz: number, seed: number): AnomalyRoom | null {
  const mx = Math.floor(gx / 96), mz = Math.floor(gz / 96);
  if (Math.hypot(mx, mz) < 1 || hash2i(mx, mz, seed + 18101) > .24) return null;
  const cx = mx * 96 + 12, cz = mz * 96 + 12;
  const distance = Math.max(Math.abs(gx - cx), Math.abs(gz - cz));
  if (distance > 18) return null;
  const kinds: AnomalyRoomKind[] = ['suspended_angles', 'convergence', 'inverted_floor'];
  return { key: `${mx},${mz}`, gx: cx, gz: cz, distance,
    anticipation: clamp((18 - distance) / 10, 0, 1), inside: distance <= 7,
    kind: kinds[Math.floor(hash2i(mx*17+71,mz*31-29,seed+18109)*3)] };
}
export interface ArchitectureSample {
  occupied: boolean; wall: boolean; broad: boolean; ceiling: number | null; relief: number;
}
/** Distinct structural grammars, not colour swaps. Main routes override these masks. */
export function sampleArchitecture(zone: ZoneId, gx: number, gz: number): ArchitectureSample {
  const x = mod(gx,24), z = mod(gz,24);
  const dx = x - 12, dz = z - 12, r = Math.hypot(dx,dz);
  switch(zone) {
    case 'enclosed_portals': return {occupied:true,wall:x%8===4 && z%8>1,broad:true,ceiling:5.8+(Math.floor(z/8)%2)*1.8,relief:0};
    case 'lattice_canopy': return {occupied: x%6<4 || z%6<4,wall:x%12===6&&z%12===6,broad:true,ceiling:null,relief:0};
    case 'vertigo_canyon': return {occupied:x<5||x>18,wall:x===5||x===18,broad:true,ceiling:32,relief:0};
    case 'fluorescent_void': return {occupied:z%8<5,wall:x%12===6&&z%8>4,broad:true,ceiling:7.8,relief:0};
    case 'pale_birch_vault': return {occupied:true,wall:x%8===4&&z%8===4,broad:true,ceiling:13+Math.floor(x/8),relief:0};
    case 'cathedral_atrium': return {occupied:r>7,wall:x%12===6&&z%12===6,broad:true,ceiling:30,relief:0};
    case 'tilted_subsidence': return {occupied:x<9||z>13,wall:x===10&&z%8>2,broad:true,ceiling:10+(z%6)*.45,relief:Math.sin(gx*.18)*.4};
    case 'catalog_well': return {occupied:r>5,wall:x%6===3&&z%6===3,broad:true,ceiling:8.4,relief:Math.floor(r/3)*.22};
    case 'monolith_collapse': return {occupied:x<7||z<7||x>19,wall:x===9&&z%12===4,broad:true,ceiling:36,relief:Math.sin(gz*.12)*.4};
    case 'paper_bindery': return {occupied:true,wall:x%12===6&&z%8===4,broad:true,ceiling:14+(Math.floor(z/8)%2)*2,relief:0};
    case 'reading_amphitheater': return {occupied:r>4,wall:false,broad:true,ceiling:23+Math.floor(r/4),relief:Math.floor(r/2)*.24};
    default: return {occupied:true,wall:false,broad:true,ceiling:12,relief:0};
  }
}
